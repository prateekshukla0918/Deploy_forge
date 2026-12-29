import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { PrismaClient, type Deployment } from "@prisma/client";
import { open } from "./engine";
export const db = new PrismaClient();
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
export class RuntimeError extends Error {}
export const label = "io.deployforge.id";
export const name = (id: string) => "deployforge-" + id;
export function redact(line: string, secrets: string[]) {
  for (const value of secrets.sort((a, b) => b.length - a.length))
    if (value) line = line.replaceAll(value, "[redacted]");
  return line
    .replace(/(https?:\/\/|\/)([^\s?]*)\?[^\s]*/gi, "$1$2?[redacted]")
    .replace(
      /(authorization|set-cookie|cookie|session|__Host-forge|forge)\s*[:=].*/gi,
      "$1=[redacted]",
    )
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|[a-f0-9]{64})\b/gi,
      "[redacted]",
    )
    .replace(
      /(bearer\s+|(?:password|secret|token|key)\s*[:=]\s*)\S+/gi,
      "$1[redacted]",
    )
    .replace(/\x1b\[[0-9;]*m/g, "")
    .slice(0, 2000);
}
export function logger(d: Deployment) {
  const secrets = Object.values(open(d.encrypted, d.projectId));
  return async (
    source: string,
    text: string,
    level = "info",
    time = new Date(),
  ) => {
    const lines = text.split(/\r?\n/).filter(Boolean).slice(-200);
    if (!lines.length) return;
    await db.deploymentLog.createMany({
      data: lines.map((line) => ({
        deploymentId: d.id,
        source,
        level,
        time,
        message: redact(line, secrets),
      })),
    });
    await db.$executeRaw`DELETE FROM "DeploymentLog" WHERE "deploymentId"=${d.id}::uuid AND id <= (SELECT id FROM "DeploymentLog" WHERE "deploymentId"=${d.id}::uuid ORDER BY id DESC OFFSET 1000 LIMIT 1)`;
  };
}

export async function run(
  tool: "git" | "docker",
  args: string[],
  opts: {
    cwd?: string;
    timeout?: number;
    signal?: AbortSignal;
    output?: (s: string) => Promise<void>;
  } = {},
) {
  const child = spawn(tool, args, {
    cwd: opts.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
    env: {
      PATH: process.env.PATH,
      HOME: "/var/empty",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.followRedirects",
      GIT_CONFIG_VALUE_0: "false",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      DOCKER_HOST: "unix://" + homedir() + "/.colima/deployforge/docker.sock",
      DOCKER_BUILDKIT: "0",
    },
  });
  let out = "",
    expired = false,
    lines: string[] = [];
  const kill = () => {
    if (child.pid)
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
  };
  const timer = setTimeout(() => {
    expired = true;
    kill();
  }, opts.timeout ?? 15000);
  opts.signal?.addEventListener("abort", kill);
  if (opts.signal?.aborted) kill();
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => {
      if (stream === child.stdout || args[0] === "logs")
        out = (out + line + "\n").slice(-512000);
      if (opts.output) {
        lines.push(line);
        if (lines.length > 200) lines.shift();
      }
    });
  }
  let writes = Promise.resolve();
  const flush = () => {
    if (lines.length && opts.output) {
      const batch = lines.join("\n");
      lines = [];
      writes = writes
        .then(() => opts.output!(batch))
        .catch(() => {
          kill();
        });
    }
  };
  const interval = setInterval(flush, 400);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    flush();
    await writes;
    if (expired) throw new RuntimeError(tool + " " + args[0] + " timed out");
    if (code !== 0) throw new RuntimeError(tool + " " + args[0] + " failed");
    return out.trim();
  } finally {
    clearInterval(interval);
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", kill);
  }
}
export const docker = (...args: string[]) => run("docker", args);
export async function owned(id: string) {
  const result = await docker(
    "ps",
    "-aq",
    "--no-trunc",
    "--filter",
    "label=" + label + "=" + id,
    "--filter",
    "name=^/" + name(id) + "$",
  );
  return result || null;
}
export async function clean(id: string) {
  const container = await owned(id);
  if (container) await docker("rm", "-fv", container);
  const tag = name(id) + ":local";
  if (
    await docker("images", "-q", "--filter", "label=" + label + "=" + id, tag)
  )
    await docker("rmi", tag);
}
export async function applicationLogs(d: Deployment) {
  if (!d.container) return;
  const last = await db.deploymentLog.findFirst({
    where: { deploymentId: d.id, source: "app" },
    orderBy: { time: "desc" },
  });
  const rows = await docker(
    "logs",
    "--timestamps",
    "--tail",
    "100",
    "--since",
    last ? new Date(last.time.getTime() + 1).toISOString() : "0",
    d.container,
  );
  if (!rows) return;
  const log = logger(d);
  for (const line of rows.split("\n")) {
    const split = line.indexOf(" "),
      time = new Date(line.slice(0, split)),
      body = line.slice(split + 1);
    if (Number.isFinite(time.getTime()))
      await log(
        "app",
        body,
        /error|fatal/i.test(body) ? "error" : "info",
        time,
      );
  }
}
