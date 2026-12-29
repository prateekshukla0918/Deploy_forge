import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { z } from "zod";
import type { Deployment, Prisma } from "@prisma/client";
import { settings } from "./engine";
import { db, docker, owned, sleep, RuntimeError } from "./runtime";
const gateway = "deployforge-nginx",
  network = "deployforge-edge",
  tag = "io.deployforge.gateway=3";
const uuid = (id: string) => z.uuid().parse(id);
export const host = (id: string) => uuid(id) + ".localhost";
export const stable = (id: string) => "http://" + host(id) + ":18080";
const exec = (...args: string[]) => docker("exec", gateway, ...args);
export async function ensureGateway() {
  if (
    !(await docker(
      "network",
      "ls",
      "-q",
      "--filter",
      "label=" + tag,
      "--filter",
      "name=^" + network + "$",
    ))
  )
    await docker("network", "create", "--label", tag, network);
  const existing = await docker(
    "ps",
    "-aq",
    "--filter",
    "label=" + tag,
    "--filter",
    "name=^/" + gateway + "$",
  );
  if (!existing)
    await docker(
      "run",
      "-d",
      "--name",
      gateway,
      "--label",
      tag,
      "--network",
      network,
      "--memory",
      "96m",
      "--cpus",
      "0.5",
      "--restart",
      "unless-stopped",
      "--log-opt",
      "max-size=1m",
      "--log-opt",
      "max-file=2",
      "-p",
      "127.0.0.1:18080:80",
      "nginx:alpine",
    );
  else if (
    (await docker("inspect", "-f", "{{.State.Running}}", gateway)) !== "true"
  )
    await docker("start", gateway);
}
export function probe(d: Deployment, front: boolean) {
  const cfg = settings.parse(d.config);
  return new Promise<{
    ok: boolean;
    detail: string;
    matched: boolean;
    release?: string;
  }>((resolve) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: front ? 18080 : d.port!,
        path: cfg.path,
        headers: { Host: host(d.projectId), "X-Forge-Probe": "health" },
        agent: false,
        signal: AbortSignal.timeout(cfg.timeout),
      },
      (res) => {
        const matched = !front || res.headers["x-deployforge-release"] === d.id;
        res.resume();
        res.on("error", () => {});
        resolve({
          ok:
            matched &&
            !!res.statusCode &&
            res.statusCode >= 200 &&
            res.statusCode < 300,
          matched,
          release: String(res.headers["x-deployforge-release"] ?? ""),
          detail: matched
            ? "HTTP " + res.statusCode
            : "Gateway target mismatch",
        });
      },
    );
    req.on("error", () =>
      resolve({
        ok: false,
        matched: false,
        detail: "Connection failed or timed out",
      }),
    );
    req.end();
  });
}
async function address(d: Deployment) {
  if (!d.container || (await owned(d.id)) !== d.container)
    throw new RuntimeError("Managed upstream missing");
  const read = () =>
    docker(
      "inspect",
      "-f",
      '{{with index .NetworkSettings.Networks "deployforge-edge"}}{{.IPAddress}}{{end}}',
      d.container!,
    );
  let ip = await read();
  if (!ip) {
    await docker("network", "connect", network, d.container);
    ip = await read();
  }
  return z.ipv4().parse(ip);
}
export function render(d: Deployment, ip: string) {
  z.ipv4().parse(ip);
  const port = settings.parse(d.config).port;
  return `server {
 listen 80;
 server_name ${host(d.projectId)};
 access_log /dev/stdout forge if=$record_request;
 error_log /dev/null;
 location / {
  resolver 127.0.0.11 valid=1s ipv6=off;
  resolver_timeout 2s;
  set $release deployforge-${uuid(d.id)};
  proxy_pass http://$release:${port};
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $forge_connection;
  proxy_connect_timeout 3s;
  proxy_read_timeout 60s;
  proxy_send_timeout 30s;
  proxy_hide_header X-DeployForge-Release;
  add_header X-DeployForge-Release ${uuid(d.id)} always;
 }
}`;
}
const base = `map $http_upgrade $forge_connection { default upgrade; "" close; }
map $http_x_forge_probe $record_request { default 1; health 0; }
log_format forge escape=json '{"release":"$sent_http_x_deployforge_release","status":$status,"seconds":$request_time,"upstream":"$upstream_header_time"}';
server { listen 80 default_server; server_name _; access_log off; error_log /dev/null; return 404; }`;
export async function upgradeLogging() {
  if (
    (await exec("cat", "/etc/nginx/conf.d/default.conf")).includes(
      "log_format forge",
    )
  )
    return;
  const active = await db.deployment.findFirst({
    where: { role: "ACTIVE", condition: "HEALTHY" },
  });
  if (active) await switchRoute(active.projectId, active, async () => {});
}
async function install(text: string) {
  const dir = await mkdtemp(join(tmpdir(), "forge-nginx-"));
  const path = "/etc/nginx/conf.d/default.conf";
  try {
    await writeFile(join(dir, "next"), text);
    await docker("cp", join(dir, "next"), gateway + ":" + path + ".next");
    await exec("mv", path + ".next", path);
    await exec("nginx", "-t");
    await exec("nginx", "-s", "reload");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
// Use one transaction-scoped lock for all worker processes and every project.
export async function switchRoute(
  projectId: string,
  target: Deployment | null,
  commit: (tx: Prisma.TransactionClient) => Promise<void>,
  invalidTest = false,
) {
  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74259901)`;
      if (target && target.projectId !== projectId)
        throw new RuntimeError("Project mismatch");
      if (
        target?.role === "ACTIVE" &&
        !(await tx.deployment.findFirst({
          where: { id: target.id, role: "ACTIVE", jobId: target.jobId },
        }))
      )
        throw new RuntimeError("Stale gateway repair");
      await ensureGateway();
      const before = await exec("cat", "/etc/nginx/conf.d/default.conf");
      const routes = await tx.deployment.findMany({
        where: {
          role: "ACTIVE",
          phase: { not: "STOPPING" },
          projectId: { not: projectId },
        },
      });
      const parts = [base];
      for (const d of routes) {
        try {
          parts.push(render(d, await address(d)));
        } catch {
          // Preserve other routes even during a transient Docker lookup failure.
          const saved = before
            .split("\n# route ")
            .find((s) => s.startsWith(d.projectId + "\n"));
          if (saved) parts.push(saved.slice(d.projectId.length + 1));
        }
        if (parts.at(-1)?.includes(host(d.projectId)))
          parts[parts.length - 1] =
            "# route " + d.projectId + "\n" + parts.at(-1);
      }
      if (target)
        parts.push(
          "# route " +
            uuid(projectId) +
            "\n" +
            render(target, await address(target)),
        );
      try {
        await install(
          parts.join("\n") + (invalidTest ? "\ninvalid_test_directive;" : ""),
        );
        if (target) {
          let ok = false;
          for (let i = 0; i < 20; i++) {
            if ((await probe(target, true)).ok) {
              ok = true;
              break;
            }
            await sleep(100);
          }
          if (!ok)
            throw new RuntimeError(
              "Gateway did not verify the intended release",
            );
        }
        await commit(tx);
      } catch (e) {
        await install(before);
        throw e instanceof RuntimeError
          ? e
          : new RuntimeError("Gateway validation or reload failed");
      }
    },
    { timeout: 60000, maxWait: 15000 },
  );
}
