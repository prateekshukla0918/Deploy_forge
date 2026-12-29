import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { InventoryView, Topology } from "@deployforge/shared";
import { Failure } from "./github";
import { inventorySamples } from "./measurements";
export const expired = (date: Date) => Date.now() - date.getTime() > 9000;
export async function requireCapacity(
  db: PrismaClient,
  id: string,
  cpu: number,
  memory: number,
) {
  const cached = await db.inventory.findUnique({ where: { projectId: id } });
  if (!cached || expired(cached.observedAt))
    throw new Failure(503, "Wait for a fresh worker inventory.");
  const { capacity } = cached.snapshot as Topology;
  if (cpu > capacity.cpu || memory * 1048576 > capacity.bytes)
    throw new Failure(400, "Limits exceed the dedicated VM capacity.");
}
async function usage(project: string, rows: Topology["releases"]) {
  const output: InventoryView["metrics"] = {};
  if (!rows.some((r) => r.runtime?.status === "running")) return output;
  try {
    for (const { metric, values } of await inventorySamples(project)) {
      const r = rows.find((r) => r.id === metric.release);
      const value = values.at(-1);
      if (
        !value ||
        !Number.isFinite(Number(value[1])) ||
        r?.role !== "ACTIVE" ||
        r.runtime?.status !== "running" ||
        !r.runtime.started ||
        value[0] * 1000 <
          Math.max(Date.now() - 15000, Date.parse(r.runtime.started))
      )
        continue;
      const sample = (output[r.id] ??= { time: value[0] * 1000 });
      if (metric.__name__ === "forge_cpu") sample.cpu = Number(value[1]);
      if (metric.__name__ === "forge_memory") sample.memory = Number(value[1]);
    }
  } catch {
    /* Metrics are optional. */
  }
  return output;
}
export function inventory(db: PrismaClient) {
  const api = Router();
  api.get("/infrastructure", async (_, res) => {
    const projects = await db.project.findMany({
      where: { ownerId: res.locals.user.id },
      select: { id: true, name: true, inventory: true },
      orderBy: { updatedAt: "desc" },
    });
    res.json(
      projects.map((p) => {
        const snapshot = p.inventory?.snapshot as Topology | undefined;
        const releases = snapshot?.releases ?? [];
        return {
          id: p.id,
          name: p.name,
          stale: !p.inventory || expired(p.inventory.observedAt),
          managed: releases.some((r) => r.runtime || r.image),
          running: releases.filter((r) => r.runtime?.status === "running")
            .length,
        };
      }),
    );
  });
  const path = "/projects/:id/infrastructure";
  api.get(path, async (req, res) => {
    const { inventory, id, name, dependencies, labApprovedAt } =
      await db.project.findUniqueOrThrow({
        where: {
          id: z.uuid().parse(req.params.id),
          ownerId: res.locals.user.id,
        },
        select: {
          name: true,
          id: true,
          labApprovedAt: true,
          dependencies: true,
          inventory: true,
        },
      });
    const snapshot = (inventory?.snapshot as Topology) ?? null;
    const stale = !inventory || expired(inventory.observedAt);
    res.json({
      id,
      name,
      labManaged: !!labApprovedAt,
      dependencies,
      snapshot,
      stale,
      observedAt: inventory?.observedAt.toISOString() ?? null,
      metrics: stale || !snapshot ? {} : await usage(id, snapshot.releases),
    } satisfies InventoryView);
  });
  api.put(path + "/dependencies", async (req, res) => {
    const { dependencies } = z
      .object({
        dependencies: z
          .array(
            z.enum(["PostgreSQL", "Redis", "MySQL", "MongoDB", "External API"]),
          )
          .max(5),
      })
      .strict()
      .parse(req.body);
    await db.project.update({
      where: { id: z.uuid().parse(req.params.id), ownerId: res.locals.user.id },
      data: { dependencies: [...new Set(dependencies)] },
    });
    res.sendStatus(204);
  });
  return api;
}
