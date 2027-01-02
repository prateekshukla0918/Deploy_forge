import { witness } from "./live-ready";
import { startLab } from "./lab-worker";
let closeLab: (() => Promise<void>) | undefined;
import { verified } from "./incidents";
import { capacity, startDiscovery } from "./discovery";
import { Worker } from "bullmq";
import {
  chmod,
  mkdtemp,
  rm,
  lstat,
  writeFile,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { switchRoute, ensureGateway } from "./gateway";
import {
  event,
  monitor,
  promote,
  ready,
  recoveryFailed,
  retire,
} from "./releases";
import type { Deployment, Stage } from "@prisma/client";
import {
  connection,
  demo,
  enqueue,
  fixture,
  jobs,
  open,
  queueName,
  settings,
  sha,
  trusted,
} from "./engine";
import {
  applicationLogs,
  clean,
  db,
  docker,
  label,
  logger,
  name,
  owned,
  run,
  RuntimeError,
} from "./runtime";
const edges: Record<Stage, Stage[]> = {
  QUEUED: ["CLONING"],
  CLONING: ["BUILDING"],
  BUILDING: ["STARTING"],
  STARTING: ["HEALTH_CHECKING"],
  HEALTH_CHECKING: ["RUNNING"],
  RUNNING: ["STOPPED", "FAILED"],
  STOPPED: ["STARTING"],
  FAILED: [],
  CANCELLED: [],
};
const pending: Stage[] = [
  "QUEUED",
  "CLONING",
  "BUILDING",
  "STARTING",
  "HEALTH_CHECKING",
];
async function processJob(id: string, jobId: string) {
  const job = await db.deployment.findUnique({ where: { id, jobId } });
  if (!job?.action || job.phase === "STABILIZING") return;
  let d: Deployment = job;
  const log = logger(d),
    tag = name(id) + ":local",
    cfg = settings.parse(d.config);
  const controller = new AbortController();
  const cancel = setInterval(async () => {
    try {
      const row = await db.deployment.findUnique({ where: { id, jobId } });
      if (!row || row.cancelled) controller.abort();
    } catch {
      controller.abort();
    }
  }, 500);
  let dir = "";
  const update = async (
    data: Partial<Omit<Deployment, "config" | "performance">>,
    check = false,
  ) => {
    d = await db.deployment.update({
      where: {
        id,
        jobId,
        stage: d.stage,
        ...(check ? { cancelled: false } : {}),
      },
      data,
    });
  };
  async function step(
    stage: Stage,
    data: Partial<Omit<Deployment, "config" | "performance">> = {},
  ) {
    if (!edges[d.stage].includes(stage)) throw Error("Invalid transition");
    await update({ stage, ...data }, true);
    await log("engine", stage);
  }
  try {
    const current = await owned(id);
    if (d.phase === "SWITCHING") {
      // Reconcile the last verified route first if a process exited mid-switch.
      const active = await db.deployment.findFirst({
        where: { projectId: d.projectId, role: "ACTIVE" },
      });
      if (!active || (active.container && (await owned(active.id))))
        await switchRoute(d.projectId, active, async () => {});
    }
    if (d.action === "remove") {
      await clean(id);
      await update({
        container: null,
        image: null,
        port: null,
        url: null,
        action: null,
        failure: d.failure,
        role: "RETIRED",
        phase: "REMOVED",
        condition: "UNAVAILABLE",
      });
      await log("engine", "Resources removed");
      return;
    }
    if (d.action === "stop") {
      if (d.role !== "ACTIVE")
        throw new RuntimeError("Only active releases can stop");
      await switchRoute(d.projectId, null, async (tx) => {
        await tx.deployment.update({
          where: { id, jobId },
          data: { phase: "STOPPING", url: null },
        });
      });
      if (current) {
        await applicationLogs(d).catch(() => {});
        await docker("stop", "-t", "4", current);
      }
      await step("STOPPED", {
        action: null,
        role: "RETIRED",
        phase: "STOPPED",
        condition: "UNAVAILABLE",
        finishedAt: new Date(),
        url: null,
      });
      await event(d, "Stopped", "Gateway route removed");
      return;
    }
    trusted(d.repository, d.branch);
    sha.parse(d.sha);
    if (d.cancelled) throw new RuntimeError("Cancelled");
    if (d.action === "rollback" || d.action === "auto")
      await event(
        d,
        "Recovery requested",
        d.action === "auto" ? "Automatic" : "Owner requested",
      );
    if (d.action === "reboot") {
      if (
        !current ||
        current !== d.container ||
        d.role !== "ACTIVE" ||
        d.stage !== "RUNNING"
      )
        throw new RuntimeError("Active container missing");
      if (d.phase !== "RESTARTING") {
        await update({
          phase: "RESTARTING",
          condition: "STARTING",
          failure: null,
        });
        await event(d, "Restart", "Owner requested container restart");
        await docker("restart", "-t", "4", current);
      }
      const binding = await docker("port", current, cfg.port + "/tcp");
      const port = Number(/^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1]);
      if (!port) throw new RuntimeError("Loopback binding unavailable");
      await update({ port });
      await ready(d, controller.signal);
      await switchRoute(d.projectId, d, async (tx) => {
        await tx.deployment.update({
          where: { id, jobId },
          data: {
            action: null,
            phase: "STABLE",
            condition: "HEALTHY",
            verifiedAt: new Date(),
            failures: 0,
            firstFailureAt: null,
          },
        });
        await verified(tx, d.projectId, new Date());
        await event(d, "Restarted", "Gateway health verified", undefined, tx);
      });
      return;
    }
    if (
      d.action === "restore" &&
      (d.role !== "ACTIVE" || d.stage !== "RUNNING" || d.phase !== "RECOVERING")
    )
      throw new RuntimeError("Stale restoration");
    if (d.action === "build") {
      if (d.stage !== "QUEUED") {
        await log("engine", "Recovering interrupted build");
        await clean(id);
        await update({
          stage: "QUEUED",
          container: null,
          image: null,
          port: null,
          url: null,
        });
      }
      await step("CLONING", { startedAt: new Date(), phase: "PREPARING" });
      dir = await mkdtemp(join(tmpdir(), "deployforge-" + id + "-"));
      const cwd = join(dir, "source"),
        signal = controller.signal;
      const git = (args: string[]) =>
        run("git", args, {
          cwd: dir,
          signal,
          timeout: 60000,
          output: (s) => log("git", s),
        });
      await log(
        "git",
        "Cloning " +
          (d.repository === demo ? "local demo" : d.repository) +
          " @ " +
          d.sha,
      );
      await git([
        "clone",
        "--no-local",
        "--no-tags",
        "--single-branch",
        "--no-checkout",
        "--branch",
        d.branch,
        "--",
        d.repository === demo ? fixture : d.repository + ".git",
        cwd,
      ]);
      await git([
        "-C",
        cwd,
        "merge-base",
        "--is-ancestor",
        d.sha,
        "refs/remotes/origin/" + d.branch,
      ]);
      await git(["-C", cwd, "checkout", "--detach", d.sha]);
      if ((await git(["-C", cwd, "rev-parse", "HEAD"])) !== d.sha)
        throw new RuntimeError("Commit mismatch");
      await rm(join(cwd, ".git"), { recursive: true, force: true });
      if (!(await lstat(join(cwd, "Dockerfile")).catch(() => null))?.isFile())
        throw new RuntimeError("Root Dockerfile required");
      // The login agent uses umask 077. Only the reviewed sample's application
      // file must be readable by the image's unprivileged node user.
      if (d.repository === demo && process.env.DEPLOYFORGE_LIVE === "1") {
        const sample = join(cwd, "server.cjs");
        if (!(await lstat(sample)).isFile())
          throw new RuntimeError("Bad fixture");
        await chmod(sample, 0o644);
      }
      await step("BUILDING", { buildStartedAt: new Date() });
      await run(
        "docker",
        [
          "build",
          "--force-rm",
          ...(d.repository === demo && process.env.DEPLOYFORGE_LIVE === "1"
            ? [
                "--cpu-period=100000",
                "--cpu-quota=50000",
                "--memory=256m",
                "--memory-swap=256m",
              ]
            : []),
          "--label",
          label + "=" + id,
          "-t",
          tag,
          ".",
        ],
        {
          cwd,
          timeout: cfg.build * 1000,
          signal,
          output: (s) => log("build", s),
        },
      );
      const image = await docker(
        "image",
        "inspect",
        "--format",
        "{{.Id}}",
        tag,
      );
      await step("STARTING", {
        image,
        originalImage: image,
        builtAt: new Date(),
      });
    } else if (d.stage === "STOPPED") {
      await step("STARTING", {
        finishedAt: null,
        condition: "STARTING",
        health: null,
        phase: "PREPARING",
      });
    }
    if (d.action === "build" || !current) {
      const limits = await capacity();
      if (cfg.cpu > limits.cpu || cfg.memory * 1048576 > limits.bytes)
        throw new RuntimeError("Resource limits exceed VM capacity");
      const image = d.image;
      if (
        !image ||
        !/^sha256:[0-9a-f]{64}$/.test(image) ||
        (await docker(
          "image",
          "inspect",
          "-f",
          '{{index .Config.Labels "io.deployforge.id"}}',
          image,
        )) !== id
      )
        throw new RuntimeError("Recorded managed image unavailable");
      if (!dir) dir = await mkdtemp(join(tmpdir(), "deployforge-" + id + "-"));

      const file = join(dir, "runtime.env");
      await writeFile(
        file,
        Object.entries(open(d.encrypted, d.projectId))
          .map(([k, v]) => k + "=" + v)
          .join("\n"),
        { mode: 0o600 },
      );
      await log("engine", "Starting container with loopback publishing");
      const container = await run(
        "docker",
        [
          "run",
          "-d",
          "--name",
          name(id),
          "--label",
          label + "=" + id,
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges",
          "--pids-limit=100",
          "--memory",
          cfg.memory + "m",
          "--cpus",
          String(cfg.cpu),
          "--log-opt",
          "max-size=2m",
          "--log-opt",
          "max-file=2",
          "--env-file",
          file,
          "-p",
          "127.0.0.1::" + cfg.port,
          image,
        ],
        { timeout: cfg.startup * 1000, signal: controller.signal },
      );
      await rm(file, { force: true });
      await update({
        container,
        originalContainer: d.originalContainer ?? container,
      });
    } else {
      if (!current || current !== d.container)
        throw new RuntimeError("Managed container unavailable");
      if (
        d.action !== "restore" ||
        (await docker("inspect", "-f", "{{.State.Running}}", current)) !==
          "true"
      )
        await docker("start", current);
    }
    const binding = await docker("port", d.container!, cfg.port + "/tcp");
    const port = Number(/^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1]);
    if (!port) throw new RuntimeError("Missing loopback binding");
    if (d.stage === "STARTING")
      await step("HEALTH_CHECKING", {
        port,
        health: "Checking",
        phase: "READINESS",
      });
    else await update({ port });
    await ready(d, controller.signal);
    await applicationLogs(d);
    if (d.action === "restore") {
      await switchRoute(d.projectId, d, async (tx) => {
        const now = new Date();
        const ms = d.incidentAt ? +now - +d.incidentAt : undefined;
        await tx.deployment.update({
          where: { id, jobId, action: "restore" },
          data: {
            action: null,
            condition: "HEALTHY",
            phase: "STABLE",
            verifiedAt: now,
            checkedAt: now,
            failures: 0,
            firstFailureAt: null,
            recoveryMs: ms,
            failure: null,
          },
        });
        await verified(tx, d.projectId, now);
        await event(d, "Service restored", "Verified through Nginx", ms, tx);
      });
      return;
    }
    await promote(d);
  } catch (e) {
    const latest = await db.deployment.findUniqueOrThrow({ where: { id } });
    if (
      !latest.action ||
      latest.jobId !== jobId ||
      latest.phase === "STABILIZING"
    )
      return;
    const reason = latest.cancelled
      ? "Cancelled"
      : e instanceof RuntimeError
        ? e.message
        : "Worker operation failed";
    await log("engine", reason, "error");
    if (latest.action === "restore") {
      await update({
        action: null,
        phase: "UNAVAILABLE",
        condition: "UNAVAILABLE",
        failure: reason,
      });
      await db.incident.updateMany({
        where: { deploymentId: id, status: "OPEN" },
        data: { status: "UNAVAILABLE", reason },
      });
      await event(d, "Recovery failed", reason);
      return;
    }
    if (latest.action === "reboot") {
      await update({
        action: null,
        phase: "STABLE",
        failure: reason,
        condition: "DEGRADED",
      });
      await event(d, "Restart failed", reason);
      return;
    }
    if (["remove", "stop"].includes(latest.action)) throw e;
    if (latest.container) await applicationLogs(latest).catch(() => {});
    if (latest.action === "rollback" || latest.action === "auto") {
      await recoveryFailed(latest, reason);
      return;
    }
    await event(latest, "Rejected", reason);
    await clean(id);
    await update({
      role: "RETIRED",
      condition: "UNAVAILABLE",
      phase: "REJECTED",
      stage: latest.cancelled ? "CANCELLED" : "FAILED",
      failure: reason,
      finishedAt: new Date(),
      action: null,
      container: null,
      image: null,
      url: null,
      port: null,
    });
  } finally {
    clearInterval(cancel);
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
const worker = new Worker(
  queueName,
  (job) => processJob(job.data.id, job.id!),
  {
    connection,
    autorun: false,
    concurrency: 1,
    stalledInterval: 10000,
    lockDuration: 20000,
  },
);
worker.on("error", () => console.error("Queue unavailable, reconnecting"));
worker.on("failed", async (job) => {
  if (job && job.attemptsMade >= 3) {
    const d = await db.deployment.findUnique({ where: { jobId: job.id } });
    if (!d?.action) return;
    const failed = pending.includes(d.stage) || d.action === "restart";
    await db.deployment.updateMany({
      where: { jobId: job.id },
      data: {
        action: null,
        failure: "Operation failed after three attempts",
        ...(failed ? { stage: "FAILED", finishedAt: new Date() } : {}),
      },
    });
  }
});
let lastSync = 0;
let busy = false;
async function sync() {
  if (busy) return;
  busy = true;
  try {
    const rows = await db.deployment.findMany({
      where: { OR: [{ action: { not: null } }, { stage: "RUNNING" }] },
    });
    for (const d of rows) {
      try {
        if (d.action && d.phase !== "STABILIZING") {
          if (!(await jobs().getJob(d.jobId))) await enqueue(d.id, d.jobId);
        } else if (d.role === "ACTIVE") {
          await monitor(d);
          if (d.container && Date.now() - (d.checkedAt?.getTime() ?? 0) >= 950)
            await applicationLogs(d).catch(() => {});
        }
      } catch {
        console.error("Release reconciliation delayed", d.id);
      }
    }
    await retire();
    lastSync = Date.now();
  } catch {
    console.error("Worker reconciliation delayed");
  } finally {
    busy = false;
  }
}
let initialized = false;
const readiness =
  process.env.DEPLOYFORGE_LIVE === "1"
    ? witness(worker, () => initialized && Date.now() - lastSync < 12000)
    : undefined;
const interval = setInterval(() => {
  if (initialized) void sync();
}, 500);
async function start() {
  await worker.waitUntilReady();
  await jobs().waitUntilReady();
  await jobs().setGlobalConcurrency(1);
  for (const file of await readdir(tmpdir()))
    if (
      /^deployforge-[a-f0-9-]{36}-\w{6}$/.test(file) &&
      (await db.deployment.findFirst({
        where: { id: file.slice(12, 48), stage: { in: pending } },
      }))
    )
      await rm(join(tmpdir(), file), { recursive: true, force: true });
  await ensureGateway();
  for (const d of await db.deployment.findMany({ where: { role: "ACTIVE" } }))
    await monitor(d, true);
  if (process.env.OBSERVABILITY !== "off") {
    void import("./collector.js")
      .then((m) => m.startCollector())
      .catch(() => console.error("Monitoring unavailable"));
  }
  closeLab = await startLab();
  startDiscovery();
  initialized = true;
  await sync();
  console.log("DeployForge deployment worker ready");
  await worker.run();
}
async function boot() {
  try {
    await start();
  } catch {
    console.error("Waiting for Redis");
    setTimeout(boot, 2000);
  }
}
void boot();
for (const sig of ["SIGINT", "SIGTERM"])
  process.once(sig, async () => {
    readiness?.close();
    clearInterval(interval);
    await closeLab?.();
    await worker.close();
    await jobs().close();
    await db.$disconnect();
    process.exit();
  });
