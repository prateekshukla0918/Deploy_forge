import { Queue, Worker } from "bullmq";
import { request } from "node:http";
import type { Experiment, Deployment } from "@prisma/client";
import type { LabSample, LabEvent } from "@deployforge/shared";
import { connection } from "./engine";
import { db, docker, owned, sleep, RuntimeError } from "./runtime";
import { read } from "./docker-read";
import { readings } from "./collector";
import { host } from "./gateway";
import { checkRelease, labBuild, kinds, type Kind } from "./lab-fixture";
import { success, stats, interruption } from "./lab-stats";

const queueName = "deployforge-lab";
const transient = ["cpu", "memory", "latency", "unhealthy"];
async function identity(d: Deployment) {
  if (!d.container || (await owned(d.id)) !== d.container)
    throw new RuntimeError("Container identity mismatch");
  const x = await read<{
    Image: string;
    State: { Running: boolean };
    HostConfig: { Memory: number; NanoCpus: number };
  }>(d.container, "json");
  if (
    x.Image !== d.image ||
    !x.State.Running ||
    x.HostConfig.Memory !== 134217728 ||
    x.HostConfig.NanoCpus !== 500000000
  )
    throw new RuntimeError("Demo image, runtime or limits changed");
  return d.container;
}
async function clear(e: Experiment, d: Deployment) {
  if (e.candidateId)
    await db.deployment.updateMany({
      where: {
        id: e.candidateId,
        projectId: e.projectId,
        role: "CANDIDATE",
        action: "build",
      },
      data: { cancelled: true },
    });
  if (!transient.includes(e.kind) || !e.injectedAt) return;
  const current = await db.deployment.findUniqueOrThrow({
    where: { id: d.id },
  });
  if (current.role !== "ACTIVE" || !current.container) return;
  const id = await identity(current);
  await docker("exec", id, "node", "server.cjs", "fault", "clear");
}
function probe(projectId: string, phase: string): Promise<LabSample> {
  const at = Date.now();
  return new Promise((resolve) => {
    const done = (status: number, release: string | null) => {
      const r = release ? readings.get(release) : null;
      resolve({
        at,
        phase,
        status,
        release,
        ms: Date.now() - at,
        ...(r && at - r.observed < 4000 && r.observed <= at ? r : {}),
      });
    };
    const req = request(
      {
        host: "127.0.0.1",
        port: 18080,
        path: "/",
        headers: { Host: host(projectId) },
        signal: AbortSignal.timeout(1100),
        agent: false,
      },
      (res) => {
        const release = String(res.headers["x-deployforge-release"] ?? "");
        res.resume();
        res.on("end", () => done(res.statusCode ?? 0, release || null));
        res.on("error", () => done(0, null));
      },
    );
    req.on("error", () => done(0, null));
    req.end();
  });
}
async function execute(e: Experiment, interrupted = false) {
  const id = e.id,
    projectId = e.projectId,
    kind = e.kind as Kind;
  const p = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const d = await db.deployment.findUniqueOrThrow({
    where: { id: e.deploymentId, projectId },
  });
  const samples = e.samples as LabSample[],
    timeline = e.timeline as LabEvent[];
  let phase = "Baseline",
    cancelled = e.cancelled,
    inject = e.injectedAt?.getTime() ?? 0;
  const mark = (title: string, detail: string) =>
    timeline.push({ at: Date.now(), title, detail });
  const save = async (state: string) => {
    const current = await db.experiment.update({
      where: { id, slot: 1 },
      data: { state, samples, timeline },
    });
    cancelled = current.cancelled;
  };
  const end = Date.now() + 95000;
  let lastTick = 0,
    lastObservation = 0;
  async function tick(state: string) {
    await sleep(Math.max(0, lastTick + e.probeMs - Date.now()));
    lastTick = Date.now();
    const s = await probe(projectId, phase);
    if (
      s.observed &&
      (s.observed <= lastObservation ||
        (phase === "Fault" && s.observed < inject))
    ) {
      delete s.cpu;
      delete s.memory;
      delete s.observed;
    }
    if (s.observed) lastObservation = s.observed;
    samples.push(s);
    await save(state);
    return s;
  }
  let problem = "",
    verified = false;
  const fail = (reason: string): never => {
    throw new RuntimeError(reason);
  };
  try {
    if (cancelled) fail("Cancelled before injection");
    if (!interrupted && Date.now() - +e.createdAt > 60000)
      fail("Queued request expired before injection");
    if (interrupted)
      fail("Worker interrupted. Injection will not be replayed.");
    if (
      !kinds.includes(kind) ||
      e.seconds < 8 ||
      e.seconds > 20 ||
      d.role !== "ACTIVE" ||
      d.action ||
      d.phase !== "STABLE"
    )
      fail("Target is no longer eligible");
    await checkRelease(p, d);
    const container = await identity(d);
    mark("Preflight", "Verified approved image, managed container and limits");
    const start = Date.now();
    while (Date.now() - start < 5200) {
      const s = await tick("BASELINE");
      if (cancelled) fail("Cancelled before injection");
      if (!success(s) || s.release !== d.id)
        fail("Baseline gateway check failed");
    }
    if ((kind === "cpu" || kind === "memory") && stats(samples)[kind] === null)
      fail("No baseline resource samples");
    const latest = await db.deployment.findUniqueOrThrow({
      where: {
        id: d.id,
        role: "ACTIVE",
        action: null,
        phase: "STABLE",
        condition: "HEALTHY",
      },
    });
    await identity(latest);
    if (kind === "unhealthy") {
      const prior = await db.deployment.findFirstOrThrow({
        where: { projectId, role: "PREVIOUS", stage: "STOPPED" },
      });
      await checkRelease(p, prior);
      if ((await owned(prior.id)) !== prior.container) fail("Standby missing");
    }
    phase = "Fault";
    inject = Date.now();
    e.injectedAt = new Date(inject);
    mark("Injection", kind + " · " + container.slice(0, 12));
    await db.experiment.update({
      where: { id, slot: 1, cancelled: false },
      data: { state: "RUNNING", injectedAt: e.injectedAt, timeline },
    });
    if (kind === "terminate") await docker("kill", container);
    else if (kind === "missing") await docker("rm", "-f", container);
    else if (kind === "deployment") {
      const target = await db.$transaction(async (tx) => {
        const target = await labBuild(tx, p, 3);
        await tx.experiment.update({
          where: { id, cancelled: false },
          data: { candidateId: target.id },
        });
        return target;
      });
      e.candidateId = target.id;
      mark("Candidate", target.id + " · pinned unhealthy version 3");
    } else
      await docker(
        "exec",
        container,
        "node",
        "server.cjs",
        "fault",
        kind,
        String(e.seconds),
      );
    let detected = false;
    const timed = ["cpu", "memory", "latency"].includes(kind);
    const deadline = inject + (timed ? e.seconds * 1000 : 45000);
    while (Date.now() < deadline) {
      const s = await tick("RUNNING");
      if (cancelled) fail("Cancelled by owner");
      if (kind === "deployment") {
        const c = await db.deployment.findUniqueOrThrow({
          where: { id: e.candidateId! },
        });
        if (c.stage === "FAILED") {
          if (c.phase !== "REJECTED" || c.failure !== "Health check timed out")
            fail("Unexpected build failure");
          mark("Rejected", "Readiness failed before promotion");
          detected = true;
        } else if (c.stage === "RUNNING") fail("Unexpected promotion");
      } else if (timed) {
        detected =
          detected ||
          (kind === "cpu"
            ? (s.cpu ?? 0) >= 15
            : kind === "memory"
              ? (s.memory ?? 0) >
                (stats(samples.filter((x) => x.phase === "Baseline")).memory ??
                  0) +
                  16000000
              : s.ms >= 180);
      }
      let incident = await db.incident.findUnique({
        where: { experimentId: id },
      });
      if (detected && !incident) {
        const action =
          kind === "deployment"
            ? "Retained healthy release"
            : "Clear bounded workload";
        incident = await db.incident.create({
          data: {
            projectId,
            deploymentId: d.id,
            experimentId: id,
            kind,
            action,
            reason:
              kind === "deployment"
                ? "Candidate failed readiness"
                : "Measured workload threshold crossed",
          },
        });
        mark("Detected", incident.reason!);
      }
      if (!timed && incident) {
        if (!detected) mark("Detected", incident.action);
        detected = true;
        if (kind === "deployment" || incident.recoveredAt) break;
        if (incident.status === "UNAVAILABLE") fail("Recovery unavailable");
      }
    }
    if (!detected)
      fail("Expected signal was not observed within the safety window");
  } catch (err) {
    problem =
      err instanceof RuntimeError
        ? err.message
        : "Preflight or injection failed";
    mark("Interrupted", problem);
  }
  phase = "After";
  mark(
    "Cleanup",
    interrupted
      ? "Reconciling interrupted job"
      : "Ending injection and checking the gateway",
  );
  await save("RECOVERING");
  let cleanup = false;
  const recoveryDeadline = Math.min(end, Date.now() + 35000);
  let healthy = 0,
    firstGood: number | null = null;
  while (Date.now() < recoveryDeadline) {
    if (!cleanup)
      try {
        await clear(e, d);
        cleanup = true;
      } catch {
        if (
          inject &&
          Date.now() > inject + e.seconds * 1000 + 2000 &&
          transient.includes(kind)
        )
          cleanup = true;
      }
    const s = await tick("RECOVERING");
    const active = await db.deployment.findFirst({
      where: { projectId, role: "ACTIVE" },
    });
    const ok =
      cleanup &&
      active &&
      s.release === active.id &&
      success(s) &&
      !active.action &&
      active.phase === "STABLE" &&
      active.condition === "HEALTHY" &&
      (kind !== "latency" || s.ms < 180) &&
      !(await db.deployment.count({
        where: { projectId, action: { not: null } },
      }));
    if (ok) {
      healthy++;
      firstGood ??= s.at + s.ms;
    } else {
      healthy = 0;
      firstGood = null;
    }
    if (healthy >= 3 && firstGood) {
      const row = await db.incident.findUnique({ where: { experimentId: id } });
      if (row && !row.recoveredAt)
        await db.incident.update({
          where: { id: row.id },
          data: { recoveredAt: new Date(firstGood), status: "RECOVERED" },
        });
      if (!verified) mark("Verified", "Nginx → " + s.release);
      verified = true;
      if (Date.now() - firstGood >= 6000) break;
    } else verified = false;
  }
  const fault = stats(samples.filter((s) => s.phase === "Fault"));
  const post = stats(
    samples.filter(
      (s) => s.phase === "After" && s.at >= (firstGood ?? Infinity) + 1700,
    ),
  );
  const incident = await db.incident.findUnique({
    where: { experimentId: id },
  });
  const last = samples.at(-1);
  const alerts = await db.alert.findMany({
    where: { projectId, createdAt: { gte: new Date(inject || Date.now()) } },
  });
  if (!problem) {
    if (
      kind === "cpu" &&
      (!alerts.some((a) => a.metric === "cpu") ||
        post.cpu === null ||
        post.cpu >= 15)
    )
      problem = "CPU alert or recovery sample missing";
    if (
      kind === "memory" &&
      (post.memory === null || post.memory >= (fault.memory ?? 0) - 12000000)
    )
      problem = "Memory release was not observed";
    if (
      kind === "latency" &&
      (!fault.failed ||
        !fault.p95 ||
        fault.p95 < 180 ||
        post.failed ||
        post.p95 === null ||
        post.p95 >= 180)
    )
      problem = "Latency change or recovery was not verified";
    if (
      kind === "unhealthy" &&
      (last?.release === d.id ||
        !alerts.some((a) => a.metric === "rollback") ||
        !fault.failed)
    )
      problem = "Rollback or alert evidence missing";
    if (
      kind === "deployment" &&
      (stats(samples).failed || samples.some((s) => s.release !== d.id))
    )
      problem = "Original release did not serve continuously";
    if (
      ["terminate", "missing"].includes(kind) &&
      (!fault.failed || !incident?.attempts || last?.release !== d.id)
    )
      problem = "Container recovery was not observed";
  }
  if (incident)
    await db.incident.update({
      where: { id: incident.id },
      data: {
        downtimeMs: interruption(samples),
        ...(!verified ? { status: "UNAVAILABLE", recoveredAt: null } : {}),
      },
    });
  if (!verified) problem = "Cleanup or gateway verification timed out";
  const state = !verified
    ? "FAILED"
    : cancelled
      ? "CANCELLED"
      : problem
        ? "FAILED"
        : "COMPLETED";
  const outcome =
    state === "CANCELLED"
      ? "Cancelled and verified healthy"
      : problem || "Expected effect observed and healthy routing verified";
  mark(state, outcome);
  await db.experiment.update({
    where: { id, slot: 1 },
    data: {
      state,
      outcome,
      timeline,
      samples,
      endedAt: new Date(),
      slot: null,
    },
  });
}
export async function startLab() {
  const queue = new Queue(queueName, { connection });
  await queue.setGlobalConcurrency(1);
  let busy = false;
  const worker = new Worker(
    queueName,
    async (job) => {
      const id = job.data.id;
      const e = await db.experiment.findUnique({ where: { id, slot: 1 } });
      if (!e) return;
      const interrupted = e.state !== "QUEUED";
      if (!interrupted) {
        const claimed = await db.experiment.updateMany({
          where: { id, state: "QUEUED" },
          data: { state: "PREPARING", startedAt: new Date() },
        });
        if (!claimed.count) return;
      }
      await execute(e, interrupted);
    },
    { connection, concurrency: 1, lockDuration: 10000, stalledInterval: 5000 },
  );
  worker.on("error", () => console.error("Lab queue unavailable"));
  worker.on("failed", (_, e) => console.error("Lab job deferred", e.name));
  queue.on("error", () => console.error("Lab queue reconnecting"));
  const loop = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const e = await db.experiment.findUnique({ where: { slot: 1 } });
      if (e && !(await queue.getJob(e.id)))
        await queue.add(
          "experiment",
          { id: e.id },
          { jobId: e.id, removeOnComplete: true, removeOnFail: true },
        );
    } catch {
      console.error("Lab reconciliation delayed");
    } finally {
      busy = false;
    }
  }, 1000);
  return async () => {
    clearInterval(loop);
    await worker.close(true);
    await queue.close();
  };
}
