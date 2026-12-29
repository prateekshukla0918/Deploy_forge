import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { available, measurements } from "./measurements";
import { defaults, ruleSchema } from "./alerts";
import { Failure } from "./github";
const windowSchema = z
  .enum(["300", "900", "3600", "86400"])
  .default("900")
  .transform(Number);
const filters = z
  .object({
    range: windowSchema,
    search: z.string().trim().max(120).default(""),
    source: z
      .enum([
        "app",
        "nginx",
        "engine",
        "git",
        "build",
        "health",
        "event",
        "rollback",
      ])
      .optional(),
    level: z.enum(["info", "warning", "error"]).optional(),
    download: z.literal("1").optional(),
  })
  .strict();
const releaseFields = {
  id: true,
  sha: true,
  branch: true,
  stage: true,
  phase: true,
  role: true,
  condition: true,
  health: true,
  checkedAt: true,
  createdAt: true,
  builtAt: true,
  buildStartedAt: true,
  startedAt: true,
  deployedAt: true,
  detectionMs: true,
  recoveryMs: true,
  rollback: true,
  events: {
    where: { kind: "Promoted" },
    select: { time: true },
    orderBy: { time: "asc" },
    take: 1,
  },
} as const;
export function observability(db: PrismaClient) {
  const api = Router();
  api.get("/notifications", async (_, res) =>
    res.json(
      await db.alert.findMany({
        where: {
          project: { ownerId: res.locals.user.id },
          resolvedAt: null,
          acknowledgedAt: null,
        },
        select: { id: true, projectId: true, metric: true, severity: true },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
    ),
  );
  const path = "/projects/:id/monitoring";
  api.use(path, async (req, res, next) => {
    res.locals.pid = (
      await db.project.findUniqueOrThrow({
        where: {
          id: z.uuid().parse(req.params.id),
          ownerId: res.locals.user.id,
        },
        select: { id: true },
      })
    ).id;
    next();
  });
  api.get(path, async (_, res) => {
    const projectId = res.locals.pid;
    const [rules, alerts, releases, events, active] = await Promise.all([
      db.alertRule.findMany({ where: { projectId } }),
      db.alert.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        take: 60,
      }),
      db.deployment.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        take: 60,
        select: releaseFields,
      }),
      db.releaseEvent.findMany({
        where: { deployment: { projectId } },
        orderBy: { time: "desc" },
        take: 60,
      }),
      db.deployment.findFirst({
        where: { projectId, role: "ACTIVE" },
        select: { id: true },
      }),
    ]);
    if (active && !releases.some((d) => d.id === active.id)) {
      // The active version may predate a long series of rejected builds.
      const current = await db.deployment.findUnique({
        where: { id: active.id },
        select: releaseFields,
      });
      if (current) releases.push(current);
    }
    res.json({
      rules: defaults.map((d) => rules.find((r) => r.metric === d.metric) ?? d),
      alerts,
      releases,
      events,
    });
  });
  api.put(path + "/rule", async (req, res) => {
    const rule = ruleSchema.parse(req.body),
      projectId = res.locals.pid;
    const data = { ...rule, projectId, since: null, updatedAt: new Date() };
    res.json(
      await db.alertRule.upsert({
        where: { projectId_metric: { projectId, metric: rule.metric } },
        create: data,
        update: data,
      }),
    );
  });
  api.post(path + "/alerts/:alert/ack", async (req, res) => {
    await db.alert.update({
      where: {
        id: z.uuid().parse(req.params.alert),
        projectId: res.locals.pid,
        acknowledgedAt: null,
      },
      data: { acknowledgedAt: new Date() },
    });
    res.sendStatus(204);
  });
  api.get(path + "/metrics", async (req, res) => {
    const { range, release } = z
      .object({ range: windowSchema, release: z.uuid() })
      .strict()
      .parse(req.query);
    const d = await db.deployment.findUniqueOrThrow({
      where: { id: release, projectId: res.locals.pid },
    });
    let result;
    try {
      if (!(await available())) throw Error();
      result = await measurements(d, range);
    } catch {
      throw new Failure(
        503,
        "Monitoring unavailable. Check Prometheus and the worker.",
      );
    }
    res.json(result);
  });
  api.get(path + "/logs", async (req, res) => {
    const f = filters.parse(req.query),
      take = f.download ? 1000 : 150;
    const deployment = { projectId: res.locals.pid },
      time = { gte: new Date(Date.now() - f.range * 1000) };
    const match = { contains: f.search, mode: "insensitive" as const };
    const [logs, events] = await Promise.all([
      db.deploymentLog.findMany({
        where: {
          deployment,
          time,
          source: f.source,
          level: f.level,
          message: match,
        },
        orderBy: { time: "desc" },
        take,
      }),
      db.releaseEvent.findMany({
        where: { deployment, time, OR: [{ detail: match }, { kind: match }] },
        orderBy: { time: "desc" },
        take,
      }),
    ]);
    const combined = [
      ...logs,
      ...events
        .map((e) => ({
          id: "event" + e.id,
          deploymentId: e.deploymentId,
          time: e.time,
          source: /rollback|recovery/i.test(e.kind)
            ? "rollback"
            : /health|readiness/i.test(e.kind)
              ? "health"
              : "event",
          level: /failed|rejected|incident/i.test(e.kind) ? "error" : "info",
          message: e.kind + " · " + e.detail,
        }))
        .filter(
          (e) =>
            (!f.source || e.source === f.source) &&
            (!f.level || e.level === f.level),
        ),
    ]
      .sort((a, b) => +b.time - +a.time)
      .slice(0, take);
    if (f.download) {
      res
        .attachment("deployforge.log")
        .type("text/plain")
        .send(
          combined
            .map((l) =>
              [
                l.time.toISOString(),
                l.deploymentId,
                l.source,
                l.level,
                l.message,
              ].join(" "),
            )
            .join("\n"),
        );
      return;
    }
    res.json(combined);
  });
  return api;
}
