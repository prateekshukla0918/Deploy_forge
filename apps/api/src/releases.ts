import { reportFailure, verified } from "./incidents";
import { read } from "./docker-read";
import type { Deployment, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import {
  db,
  clean,
  owned,
  docker,
  RuntimeError,
  sleep,
  logger,
} from "./runtime";
import { probe, stable, switchRoute } from "./gateway";
import { settings } from "./engine";
export const event = (
  d: Deployment,
  kind: string,
  detail: string,
  duration?: number,
  tx: Prisma.TransactionClient = db,
) =>
  tx.releaseEvent.create({
    data: { deploymentId: d.id, kind, detail, duration },
  });
const recovery = (d: Deployment) =>
  d.action === "rollback" || d.action === "auto";
export async function ready(d: Deployment, signal: AbortSignal) {
  const c = settings.parse(d.config),
    end = Date.now() + (c.startup + c.grace) * 1000;
  let count = 0;
  await event(
    d,
    "Readiness",
    "Waiting for " + c.successes + " consecutive successes",
  );
  if (c.grace) await sleep(c.grace * 1000);
  while (Date.now() < end && !signal.aborted) {
    const r = await probe(d, false);
    count = r.ok ? count + 1 : 0;
    await db.deployment.update({
      where: { id: d.id },
      data: {
        health: r.detail,
        condition: count >= c.successes ? "HEALTHY" : "STARTING",
        checkedAt: new Date(),
        successes: count,
      },
    });
    await logger(d)("health", c.path + " " + r.detail);
    if (count >= c.successes) return;
    await sleep(Math.min(c.interval * 1000, Math.max(0, end - Date.now())));
  }
  throw new RuntimeError("Health check timed out");
}
export async function promote(d: Deployment) {
  const reverting = recovery(d),
    auto = d.action === "auto";
  await db.deployment.update({
    where: { id: d.id },
    data: { phase: "SWITCHING" },
  });
  await event(d, "Switching", "Checking Nginx configuration and routing");
  await switchRoute(d.projectId, d, async (tx) => {
    const prior = await tx.deployment.findFirst({
      where: { projectId: d.projectId, role: "ACTIVE" },
    });
    const now = new Date();
    await verified(tx, d.projectId, now);
    const ms =
      d.incidentAt && reverting ? now.getTime() - d.incidentAt.getTime() : null;
    if (prior) {
      await tx.deployment.updateMany({
        where: { projectId: d.projectId, role: "PREVIOUS", id: { not: d.id } },
        data: { role: "RESERVE" },
      });
      // Release the unique standby slot before moving the old active version.
      await tx.deployment.update({
        where: { id: d.id },
        data: { role: "CANDIDATE" },
      });
      await tx.deployment.update({
        where: { id: prior.id },
        data: auto
          ? {
              role: "RETIRED",
              stage: "FAILED",
              phase: "ROLLED_BACK",
              rollback: "RECOVERED",
              recoveryMs: ms,
              condition: "UNHEALTHY",
              url: null,
              finishedAt: now,
              failure: prior.reason,
            }
          : { role: "PREVIOUS", phase: "STANDBY", url: null },
      });
      if (auto) {
        await tx.deployment.updateMany({
          where: { projectId: d.projectId, role: "RESERVE" },
          data: { role: "PREVIOUS" },
        });
        await event(
          prior,
          "Automatic rollback",
          "Traffic restored to " + d.sha,
          ms ?? undefined,
          tx,
        );
      }
    }
    await tx.deployment.update({
      where: { id: d.id, jobId: d.jobId, cancelled: false },
      data: {
        stage: "RUNNING",
        role: "ACTIVE",
        phase: "STABILIZING",
        condition: "HEALTHY",
        url: stable(d.projectId),
        promotedAt: now,
        verifiedAt: now,
        checkedAt: now,
        deployedAt: now,
        finishedAt: null,
        failure: null,
        failures: 0,
        rollback: reverting ? "SUCCEEDED" : null,
        recoveryMs: ms,
        originalImage: d.originalImage ?? d.image,
        originalContainer: d.originalContainer ?? d.container,
      },
    });
    await event(
      d,
      reverting
        ? auto
          ? "Automatic recovery"
          : "Manual rollback"
        : "Promoted",
      "Verified release " + d.sha + " through Nginx",
      ms ?? undefined,
      tx,
    );
  });
  await logger(d)("engine", "RUNNING " + stable(d.projectId));
}
async function finalize(d: Deployment) {
  const previous = await db.deployment.findFirst({
    where: { projectId: d.projectId, role: "PREVIOUS" },
  });
  if (previous?.stage === "RUNNING") {
    const id = await owned(previous.id);
    if (id) await docker("stop", "-t", "3", id);
    await db.deployment.update({
      where: { id: previous.id },
      data: {
        stage: "STOPPED",
        finishedAt: new Date(),
        condition: "UNAVAILABLE",
      },
    });
  }
  await db.$transaction(async (tx) => {
    await tx.deployment.updateMany({
      where: {
        projectId: d.projectId,
        OR: [{ role: "RESERVE" }, { role: "RETIRED", phase: "STOPPED" }],
      },
      data: { role: "RETIRED", phase: "EXPIRED" },
    });
    await tx.deployment.update({
      where: { id: d.id, phase: "STABILIZING" },
      data: { phase: "STABLE", action: null },
    });
    await event(d, "Stable", "Stabilization checks passed", undefined, tx);
  });
}
export async function retire() {
  const stale = await db.deployment.findMany({
    where: {
      role: "RETIRED",
      phase: { in: ["EXPIRED", "ROLLED_BACK", "REJECTED"] },
      action: null,
      OR: [{ image: { not: null } }, { container: { not: null } }],
    },
  });
  for (const d of stale) {
    await clean(d.id);
    await db.deployment.update({
      where: { id: d.id },
      data: { container: null, image: null, port: null },
    });
  }
}
async function incident(d: Deployment, reason: string) {
  // Only repair an exited or absent managed container. HTTP failures use the existing rollback path.
  let repair = "";
  if (
    d.phase === "STABLE" &&
    d.container &&
    d.image &&
    (!d.incidentAt || Date.now() - +d.incidentAt >= 60000)
  ) {
    const current = await owned(d.id);
    if (!current) repair = "Recreate from recorded image";
    else if (
      current === d.container &&
      (await read<{ State: { Status: string } }>(current, "json")).State
        .Status === "exited"
    )
      repair = "Restart stopped container";
  }
  await db.$transaction(async (tx) => {
    const candidate = await tx.deployment.findFirst({
      where: {
        projectId: d.projectId,
        id: { not: d.id },
        action: { not: null },
      },
    });
    if (candidate) return;
    const previous = await tx.deployment.findFirst({
      where: { projectId: d.projectId, role: "PREVIOUS" },
    });
    const canRecover =
      previous?.image &&
      !(
        d.rollback === "SUCCEEDED" &&
        d.promotedAt &&
        Date.now() - d.promotedAt.getTime() < 60000
      );
    const at = new Date();
    await reportFailure(
      tx,
      d,
      reason,
      repair || (canRecover ? "Automatic rollback" : "Unavailable"),
      at,
    );
    if (repair) {
      await tx.deployment.update({
        where: { id: d.id, role: "ACTIVE", action: null, jobId: d.jobId },
        data: {
          phase: "RECOVERING",
          condition: "UNHEALTHY",
          reason,
          incidentAt: at,
          action: "restore",
          jobId: randomUUID(),
          detectionMs: d.firstFailureAt ? +at - +d.firstFailureAt : null,
        },
      });
      await event(d, "Incident", reason, undefined, tx);
      await event(d, "Recovery requested", repair, undefined, tx);
      return;
    }
    await tx.deployment.update({
      where: { id: d.id, role: "ACTIVE", jobId: d.jobId, action: d.action },
      data: {
        condition: canRecover ? "UNHEALTHY" : "UNAVAILABLE",
        action: null,
        rollback: canRecover ? "IN_PROGRESS" : "UNAVAILABLE",
        reason: canRecover ? reason : reason + " · No eligible fallback",
        incidentAt: at,
        detectionMs: d.firstFailureAt
          ? at.getTime() - d.firstFailureAt.getTime()
          : null,
        phase: canRecover ? "RECOVERING" : "UNAVAILABLE",
      },
    });
    await event(
      d,
      "Incident",
      canRecover ? reason : reason + " · No eligible fallback",
      undefined,
      tx,
    );
    if (canRecover)
      await tx.deployment.update({
        where: { id: previous.id },
        data: {
          action: "auto",
          jobId: randomUUID(),
          rollback: "PENDING",
          incidentAt: at,
          reason,
        },
      });
  });
}
export async function monitor(d: Deployment, boot = false) {
  if (
    d.role !== "ACTIVE" ||
    (d.action && d.phase !== "STABILIZING") ||
    d.phase === "RECOVERING"
  )
    return;
  const c = settings.parse(d.config);
  if (
    !boot &&
    d.checkedAt &&
    Date.now() - d.checkedAt.getTime() < c.interval * 1000
  )
    return;
  let r = await probe(d, true);
  if (!r.matched || !r.ok) {
    const direct = await probe(d, false);
    if (
      direct.ok &&
      (!r.matched || r.detail === "HTTP 502" || r.detail === "HTTP 504")
    ) {
      try {
        await switchRoute(d.projectId, d, async () => {});
        r = await probe(d, true);
      } catch {
        r = { ...r, detail: "Gateway unavailable" };
      }
    }
  }
  const failures = r.ok ? 0 : d.failures + 1;
  const limit = c.failures + (r.detail.startsWith("Connection") ? 1 : 0);
  const condition = r.ok
    ? "HEALTHY"
    : failures >= limit
      ? "UNHEALTHY"
      : "DEGRADED";
  const now = new Date();
  const changed = await db.deployment.updateMany({
    where: { id: d.id, role: "ACTIVE", action: d.action, jobId: d.jobId },
    data: {
      condition: d.phase === "UNAVAILABLE" && !r.ok ? "UNAVAILABLE" : condition,
      failures,
      firstFailureAt: r.ok ? null : (d.firstFailureAt ?? now),
      successes: r.ok ? d.successes + 1 : 0,
      checkedAt: now,
      health: r.detail,
      ...(r.ok
        ? {
            verifiedAt: now,
            url: stable(d.projectId),
            ...(d.phase === "UNAVAILABLE" ? { phase: "STABLE" } : {}),
          }
        : {}),
    },
  });
  if (!changed.count) return;
  if (r.ok && d.phase === "UNAVAILABLE") await verified(db, d.projectId, now);
  if (condition !== d.condition && d.phase !== "UNAVAILABLE")
    await event(d, "Health", condition + " · " + r.detail);
  if (failures >= limit && d.phase !== "UNAVAILABLE") {
    if (r.detail === "Gateway unavailable") {
      await db.$transaction(async (tx) => {
        await tx.deployment.update({
          where: { id: d.id, role: "ACTIVE", jobId: d.jobId, action: d.action },
          data: {
            condition: "UNAVAILABLE",
            health: r.detail,
            phase: "UNAVAILABLE",
            action: null,
          },
        });
        await reportFailure(tx, d, r.detail, "Unavailable", now);
      });
    } else
      await incident(
        d,
        r.detail + " after " + failures + " consecutive failures",
      );
  }
  if (
    r.ok &&
    d.phase === "STABILIZING" &&
    d.promotedAt &&
    now.getTime() - d.promotedAt.getTime() >= c.stabilize * 1000
  )
    await finalize(d);
}
export async function recoveryFailed(d: Deployment, reason: string) {
  await db.$transaction(async (tx) => {
    const prior = await tx.deployment.findFirst({
      where: { projectId: d.projectId, role: "ACTIVE" },
    });
    if (prior && d.action === "auto")
      await tx.incident.updateMany({
        where: { deploymentId: prior.id, status: "OPEN" },
        data: { status: "UNAVAILABLE", reason },
      });
    if (prior && d.action === "auto")
      await tx.deployment.update({
        where: { id: prior.id },
        data: {
          phase: "UNAVAILABLE",
          condition: "UNAVAILABLE",
          rollback: "FAILED",
          reason,
        },
      });
    await tx.deployment.update({
      where: { id: d.id },
      data: {
        stage: "FAILED",
        action: null,
        role: "RETIRED",
        phase: "REJECTED",
        failure: reason,
        condition: "UNAVAILABLE",
        rollback: "FAILED",
        finishedAt: new Date(),
      },
    });
    await event(d, "Recovery failed", reason, undefined, tx);
  });
}
