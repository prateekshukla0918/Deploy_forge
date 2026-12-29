import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { LabSample } from "@deployforge/shared";
import { Failure } from "./github";
import { checkRelease, kinds, lockProject, plans } from "./lab-fixture";
import { stats, interruption, alertDelay } from "./lab-stats";
const select = {
  id: true,
  projectId: true,
  kind: true,
  state: true,
  createdAt: true,
  outcome: true,
};
const project = { select: { name: true } };
export function labRoutes(db: PrismaClient) {
  const api = Router();
  api.get("/lab", async (_, res) => {
    const ownerId = res.locals.user.id;
    const projects = await db.project.findMany({
      where: { ownerId, labApprovedAt: { not: null } },
      include: {
        deployments: {
          where: {
            OR: [
              { action: { not: null } },
              { role: { in: ["ACTIVE", "PREVIOUS"] } },
            ],
          },
        },
      },
    });
    const runs = await db.experiment.findMany({
      where: { project: { ownerId } },
      orderBy: { createdAt: "desc" },
      select,
      take: 100,
    });
    res.json({
      plans,
      runs,
      projects: projects.map((p) => {
        const active = p.deployments.find((r) => r.role === "ACTIVE");
        return {
          id: p.id,
          name: p.name,
          ready:
            active?.phase === "STABLE" &&
            active.condition === "HEALTHY" &&
            !p.deployments.some((r) => r.action),
          standby: p.deployments.some((r) => r.role === "PREVIOUS" && r.image),
          release: active?.id ?? null,
        };
      }),
    });
  });
  api.post("/lab", async (req, res) => {
    const { projectId, kind, seconds } = z
      .object({
        projectId: z.uuid(),
        kind: z.enum(kinds),
        seconds: z.number().int().min(8).max(20),
        confirm: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const result = await db
      .$transaction(async (tx) => {
        const p = await tx.project.findUniqueOrThrow({
          where: { id: projectId, ownerId: res.locals.user.id },
        });
        await lockProject(tx, p.id);
        const d = await tx.deployment.findFirst({
          where: {
            projectId,
            role: "ACTIVE",
            phase: "STABLE",
            condition: "HEALTHY",
            stage: "RUNNING",
          },
        });
        if (
          !d ||
          !p.labApprovedAt ||
          (await tx.deployment.count({
            where: { projectId, action: { not: null } },
          }))
        )
          throw new Failure(409, "Select a stable operator-approved demo.");
        await checkRelease(p, d);
        if (
          (kind === "terminate" || kind === "missing") &&
          d.incidentAt &&
          Date.now() - +d.incidentAt < 60000
        )
          throw new Failure(
            409,
            "Recovery cooldown. Wait one minute after the incident.",
          );
        if (kind === "unhealthy") {
          const previous = await tx.deployment.findFirst({
            where: { projectId, role: "PREVIOUS", stage: "STOPPED" },
          });
          if (
            !previous ||
            (d.rollback === "SUCCEEDED" &&
              d.promotedAt &&
              Date.now() - +d.promotedAt < 60000)
          )
            throw new Failure(
              409,
              "Refresh the healthy pair with npm run lab:prepare before testing rollback.",
            );
          await checkRelease(p, previous);
        }
        return tx.experiment.create({
          data: {
            projectId,
            kind,
            seconds,
            deploymentId: d.id,
            expected: plans[kind].effect,
          },
          select,
        });
      })
      .catch((e) => {
        if (e.code === "P2002")
          throw new Failure(
            409,
            "Another experiment is running. Try again later.",
          );
        throw e;
      });
    res.status(202).json(result);
  });
  api.post("/lab/:id/cancel", async (req, res) => {
    const where = {
      id: z.uuid().parse(req.params.id),
      project: { ownerId: res.locals.user.id },
      slot: 1,
    };
    await db.experiment.update({ where, data: { cancelled: true } });
    res.sendStatus(204);
  });
  api.get("/lab/:id", async (req, res) => {
    const e = await db.experiment.findUniqueOrThrow({
      where: {
        id: z.uuid().parse(req.params.id),
        project: { ownerId: res.locals.user.id },
      },
      include: { incident: { include: { project } }, project },
    });
    const samples = e.samples as LabSample[];
    const { alerts: windowAlerts, events } = await evidence(
      db,
      e.projectId,
      e.createdAt,
      e.endedAt,
    );
    const i = e.incident;
    const since = e.injectedAt;
    const alerts = windowAlerts.filter((a) => since && a.createdAt >= since);
    const report = {
      ...e,
      events,
      alerts,
      stats: Object.fromEntries(
        ["All", "Baseline", "Fault", "After"].map((phase) => [
          phase,
          stats(samples.filter((s) => phase === "All" || s.phase === phase)),
        ]),
      ),
      detectionMs: i && since ? +i.detectedAt - +since : null,
      recoveryMs: i?.recoveredAt ? +i.recoveredAt - +i.detectedAt : null,
      downtimeMs: interruption(samples),
      alertMs: alertDelay(e.kind, since, alerts),
      attempts: i?.attempts ?? 0,
    };
    if (req.query.download === "1")
      res.attachment("experiment-" + e.id + ".json");
    res.json(report);
  });
  api.get("/incidents", async (_, res) =>
    res.json(
      await db.incident.findMany({
        where: { project: { ownerId: res.locals.user.id } },
        include: { project },
        orderBy: { detectedAt: "desc" },
        take: 100,
      }),
    ),
  );
  api.get("/incidents/:id", async (req, res) => {
    const i = await db.incident.findUniqueOrThrow({
      where: {
        id: z.uuid().parse(req.params.id),
        project: { ownerId: res.locals.user.id },
      },
      include: {
        project,
        experiment: {
          select: { createdAt: true, injectedAt: true, endedAt: true },
        },
      },
    });
    const from =
      i.experiment?.injectedAt ??
      i.experiment?.createdAt ??
      new Date(+i.detectedAt - 10000);
    const end = i.experiment?.endedAt ?? i.recoveredAt;
    const logs = await db.deploymentLog.findMany({
      where: {
        deploymentId: i.deploymentId,
        time: { gte: from, lte: end ?? undefined },
        source: { in: ["engine", "health", "nginx"] },
      },
      orderBy: { time: "desc" },
      take: 25,
      select: { time: true, message: true, source: true },
    });
    const signals = await evidence(db, i.projectId, from, end);
    res.json({ ...i, logs, ...signals });
  });
  api.post("/incidents/:id/:action", async (req, res) => {
    const action = z.enum(["acknowledge", "resolve"]).parse(req.params.action);
    const where = {
      id: z.uuid().parse(req.params.id),
      project: { ownerId: res.locals.user.id },
    };
    const i = await db.incident.findUniqueOrThrow({ where });
    if (action === "resolve" && (!i.recoveredAt || !i.acknowledgedAt))
      throw new Failure(
        409,
        "Acknowledge and verify recovery before resolving.",
      );
    await db.incident.update({
      where: {
        ...where,
        resolvedAt: null,
        ...(action === "acknowledge" ? { acknowledgedAt: null } : {}),
      },
      data:
        action === "acknowledge"
          ? { acknowledgedAt: new Date() }
          : { resolvedAt: new Date(), status: "RESOLVED" },
    });
    res.sendStatus(204);
  });
  return api;
}
async function evidence(
  db: PrismaClient,
  projectId: string,
  from: Date,
  to: Date | null,
) {
  const time = { gte: from, lte: to ?? undefined };
  const alerts = await db.alert.findMany({
    where: { projectId, createdAt: time },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  const events = await db.releaseEvent.findMany({
    where: { deployment: { projectId }, time },
    orderBy: { time: "asc" },
    take: 100,
  });
  return { alerts, events };
}
