import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
export const metrics = [
  "cpu",
  "memory",
  "errors",
  "latency",
  "unavailable",
  "failed",
  "rollback",
] as const;
export type Metric = (typeof metrics)[number];
export const ruleSchema = z
  .object({
    metric: z.enum(metrics),
    threshold: z.number().positive().max(100000),
    seconds: z.number().int().min(1).max(600),
    severity: z.enum(["warning", "critical"]),
    enabled: z.boolean(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      (["memory", "errors"].includes(v.metric) && v.threshold > 100) ||
      (["unavailable", "failed", "rollback"].includes(v.metric) &&
        v.threshold !== 1)
    )
      ctx.addIssue({
        code: "custom",
        message: "Use 1 for event rules or at most 100 percent.",
      });
  });
export const defaults = metrics.map((metric, i) => ({
  metric,
  threshold: [85, 85, 5, 500, 1, 1, 1][i],
  seconds: i >= 4 ? 2 : 15,
  enabled: true,
  severity: i >= 4 ? "critical" : "warning",
}));
export type Observation = { value: number; release: string; eventId?: number };
export async function evaluate(
  db: PrismaClient,
  projectId: string,
  observations: Partial<Record<Metric, Observation>>,
) {
  const rules = await db.alertRule.findMany({ where: { projectId } });
  if (rules.length < defaults.length)
    await db.alertRule.createMany({
      data: defaults.map((r) => ({ ...r, projectId })),
      skipDuplicates: true,
    });
  const alerts = await db.alert.findMany({
    where: { projectId, resolvedAt: null },
  });
  const now = new Date();
  for (const rule of rules) {
    const { metric, threshold, seconds, severity } = rule;
    const sample = observations[metric as Metric],
      active = alerts.find((a) => a.metric === metric);
    const where = { projectId_metric: { projectId, metric } };
    if (!rule.enabled || !sample || sample.value < threshold) {
      if (rule.since)
        await db.alertRule.update({ where, data: { since: null } });
      if (active && (!rule.enabled || sample))
        await db.$transaction([
          db.alert.update({
            where: { id: active.id },
            data: { resolvedAt: now },
          }),
          db.alertRule.update({
            where,
            data: { cooldownUntil: new Date(+now + 30000), since: null },
          }),
        ]);
      continue;
    }
    if (active || (rule.cooldownUntil && rule.cooldownUntil > now)) continue;
    if (!rule.since) {
      await db.alertRule.update({ where, data: { since: now } });
      continue;
    }
    if (+now - +rule.since < seconds * 1000) continue;
    if (
      sample.eventId &&
      (await db.alert.findFirst({
        where: { projectId, metric, eventId: sample.eventId },
      }))
    )
      continue;
    const reason = sample.eventId
      ? metric + " event #" + sample.eventId
      : metric +
        " " +
        Number(sample.value.toFixed(2)) +
        " ≥ " +
        threshold +
        " for " +
        seconds +
        "s";
    await db.alert.create({
      data: {
        projectId,
        deploymentId: sample.release,
        metric,
        eventId: sample.eventId,
        severity,
        reason,
      },
    });
  }
}
