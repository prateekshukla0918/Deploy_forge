import type { Deployment, Prisma } from "@prisma/client";
export async function reportFailure(
  tx: Prisma.TransactionClient,
  d: Deployment,
  reason: string,
  action: string,
  at: Date,
) {
  const experiment = await tx.experiment.findFirst({
    where: {
      projectId: d.projectId,
      slot: 1,
      deploymentId: d.id,
      injectedAt: { not: null },
    },
  });
  const data = {
    projectId: d.projectId,
    deploymentId: d.id,
    kind: experiment?.kind ?? "Application failure",
    reason,
    action,
    attempts: action === "Unavailable" ? 0 : 1,
    detectedAt: at,
    firstFailureAt: d.firstFailureAt,
    status: action === "Unavailable" ? "UNAVAILABLE" : "OPEN",
  };
  if (experiment)
    await tx.incident.upsert({
      where: { experimentId: experiment.id },
      create: { ...data, experimentId: experiment.id },
      update: data,
    });
  else await tx.incident.create({ data });
}
export async function verified(
  tx: Prisma.TransactionClient,
  projectId: string,
  at: Date,
) {
  const rows = await tx.incident.findMany({
    where: {
      projectId,
      recoveredAt: null,
      status: { in: ["OPEN", "UNAVAILABLE"] },
      firstFailureAt: { not: null },
    },
  });
  for (const row of rows)
    await tx.incident.update({
      where: { id: row.id },
      data: {
        recoveredAt: at,
        downtimeMs: +at - +row.firstFailureAt!,
        status: "RECOVERED",
      },
    });
}
