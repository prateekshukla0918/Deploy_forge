import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Deployment, Prisma, Project } from "@prisma/client";
import { demo, fixture, settings, sha, seal, trusted, open } from "./engine";
import { Failure } from "./github";

export const kinds = [
  "terminate",
  "missing",
  "unhealthy",
  "cpu",
  "memory",
  "latency",
  "deployment",
] as const;
export type Kind = (typeof kinds)[number];
export const plans: Record<Kind, { name: string; effect: string }> = {
  terminate: {
    name: "Container termination",
    effect:
      "Kill the active demo container once. Expect failed probes until the monitor restarts it and verifies Nginx.",
  },
  missing: {
    name: "Missing container",
    effect:
      "Remove the active demo container once. Expect recreation from its recorded image and gateway verification.",
  },
  unhealthy: {
    name: "Unhealthy application",
    effect:
      "Return HTTP 503 on the demo and health routes. Expect detection, automatic rollback to the standby and an alert.",
  },
  cpu: {
    name: "CPU stress",
    effect:
      "Run one busy thread under a 0.5 CPU cap. Expect a CPU threshold alert and a return toward baseline.",
  },
  memory: {
    name: "Memory pressure",
    effect:
      "Allocate 32 MiB inside a 128 MiB limit. Release the allocation by terminating its worker thread.",
  },
  latency: {
    name: "Network degradation",
    effect:
      "Delay demo responses by 220 ms and fail every fourth request. Health checks and other services stay unaffected.",
  },
  deployment: {
    name: "Failed deployment",
    effect:
      "Build a pinned HTTP 503 candidate. Expect rejection before traffic moves, with the original release still serving.",
  },
};
export const config = settings.parse({
  interval: 1,
  failures: 2,
  stabilize: 3,
  startup: 6,
  build: 30,
  cpu: 0.5,
  memory: 128,
});
const env = { FORGE_LAB: "disposable" };
export const version = async (v: number) =>
  sha.parse(
    (
      await readFile(join(dirname(fixture), "version-" + v + ".sha"), "utf8")
    ).trim(),
  );
export function checkProject(p: Project) {
  if (!p.labApprovedAt || p.repositoryUrl !== demo || p.branch !== "main")
    throw new Failure(403, "Requires an operator-approved disposable project.");
  trusted(demo, "main");
}
export async function checkRelease(p: Project, d: Deployment) {
  checkProject(p);
  if (
    d.projectId !== p.id ||
    d.repository !== demo ||
    d.branch !== "main" ||
    d.trigger !== "lab" ||
    !d.container ||
    !d.image ||
    !isDeepStrictEqual(config, d.config) ||
    !isDeepStrictEqual(open(d.encrypted, p.id), env) ||
    !(await Promise.all([version(1), version(2)])).includes(d.sha)
  )
    throw new Failure(409, "A pinned disposable release is required.");
}
export async function labBuild(
  tx: Prisma.TransactionClient,
  p: Project,
  v: 1 | 2 | 3,
) {
  checkProject(p);
  return tx.deployment.create({
    data: {
      projectId: p.id,
      repository: demo,
      branch: "main",
      sha: await version(v),
      stage: "QUEUED",
      trigger: "lab",
      action: "build",
      jobId: randomUUID(),
      config,
      encrypted: seal(env, p.id),
    },
  });
}
export async function lockProject(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${id}::uuid FOR UPDATE`;
  if (await tx.experiment.findFirst({ where: { projectId: id, slot: 1 } }))
    throw new Failure(409, "An experiment is in progress.");
}
