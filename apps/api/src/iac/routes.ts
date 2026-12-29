import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { zipSync, strToU8 } from "fflate";
import { configuration, defaults, generate, graph } from "./templates";
import { approved, awsEnabled, current, change, expires } from "./policy";
import { Failure } from "../github";
const key = z.uuid();
const revision = z.number().int().positive();
const conflict = () =>
  new Failure(409, "Stack busy or revision changed. Refresh to continue.");
const runInput = z.discriminatedUnion("operation", [
  z
    .object({
      revision,
      operation: z.enum(["validate", "plan", "refresh", "destroy-plan"]),
    })
    .strict(),
  z
    .object({
      revision,
      operation: z.enum(["apply", "destroy"]),
      planId: key,
      confirm: z.literal(true),
    })
    .strict(),
]);
export function cloud(db: PrismaClient) {
  const api = Router();
  const owned = (id: unknown, ownerId: string) => ({
    id: key.parse(id),
    project: { ownerId },
  });
  api.get("/", async (_, res) => {
    const ownerId = res.locals.user.id;
    const projects = await db.project.findMany({
      where: { ownerId, labApprovedAt: null },
      select: { id: true, name: true },
      orderBy: { updatedAt: "desc" },
    });
    const stacks = await db.stack.findMany({
      where: { project: { ownerId } },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        projectId: true,
        name: true,
        status: true,
        provider: true,
        revision: true,
      },
    });
    res.json({
      projects,
      stacks,
      defaults,
      graphs: { local: graph(defaults.local), aws: graph(defaults.aws) },
    });
  });
  api.post("/", async (req, res) => {
    const { projectId, config } = z
      .object({ projectId: key, config: configuration })
      .strict()
      .parse(req.body);
    await db.project.findUniqueOrThrow({
      where: {
        id: projectId,
        ownerId: res.locals.user.id,
        labApprovedAt: null,
      },
    });
    const stack = await db.stack
      .create({
        data: {
          projectId,
          config,
          name: config.name,
          provider: config.provider,
        },
      })
      .catch((e) => {
        if (e.code === "P2002")
          throw new Failure(
            409,
            "Choose a unique stack name for this project.",
          );
        throw e;
      });
    res.status(201).json(stack);
  });
  api.get("/:id", async (req, res) => {
    const stack = await db.stack.findUniqueOrThrow({
      where: owned(req.params.id, res.locals.user.id),
      include: {
        project: { select: { name: true } },
        runs: { orderBy: { createdAt: "desc" }, take: 40 },
      },
    });
    const plan = stack.runs.find((r) => r.id === stack.readyPlan);
    res.json({
      ...stack,
      runs: stack.runs.map((r) => ({ ...r, digest: undefined })),
      files: generate(stack.config, stack.id, stack.projectId),
      awsEnabled: awsEnabled(stack),
      approved: plan ? await approved(stack, plan) : false,
      expiresAt: plan?.endedAt ? +plan.endedAt + expires : null,
      expired: !!plan?.endedAt && Date.now() >= +plan.endedAt + expires,
    });
  });
  api.get("/:id/files", async (req, res) => {
    const s = await db.stack.findUniqueOrThrow({
      where: owned(req.params.id, res.locals.user.id),
    });
    const files = generate(s.config, s.id, s.projectId);
    res
      .attachment(s.name + "-r" + s.revision + ".zip")
      .send(
        Buffer.from(
          zipSync(
            Object.fromEntries(
              Object.entries(files).map(([k, v]) => [k, strToU8(v)]),
            ),
          ),
        ),
      );
  });
  api.put("/:id", async (req, res) => {
    const { config, revision: r } = z
      .object({ config: configuration, revision })
      .strict()
      .parse(req.body);
    const where = owned(req.params.id, res.locals.user.id);
    const s = await db.stack.findUniqueOrThrow({ where });
    if (s.provider !== config.provider || s.busy || s.revision !== r)
      throw conflict();
    const old = configuration.parse(s.config);
    if (
      old.provider === "aws" &&
      config.provider === "aws" &&
      old.region !== config.region &&
      (s.recorded as unknown[]).length
    )
      throw new Failure(
        409,
        "Destroy existing resources before changing region.",
      );
    await db.stack
      .update({
        where: { ...where, revision: r, busy: false },
        data: {
          config,
          name: config.name,
          status: "DRAFT",
          readyPlan: null,
          revision: { increment: 1 },
        },
      })
      .catch((e) => {
        if (e.code === "P2002")
          throw new Failure(409, "Stack name already exists.");
        throw conflict();
      });
    res.sendStatus(204);
  });
  api.post("/:id/review", async (req, res) => {
    const { planId } = z.object({ planId: key }).strict().parse(req.body);
    const stack = await db.stack.findUniqueOrThrow({
      where: owned(req.params.id, res.locals.user.id),
    });
    if (stack.busy) throw conflict();
    current(
      stack,
      await db.stackRun.findUnique({
        where: { id: planId, stackId: stack.id },
      }),
    );
    await db.stackRun.update({
      where: { id: planId, stack: { readyPlan: planId, busy: false } },
      data: { reviewedAt: new Date() },
    });
    res.sendStatus(204);
  });
  api.post("/:id/runs", async (req, res) => {
    const input = runInput.parse(req.body);
    const where = owned(req.params.id, res.locals.user.id);
    const r = await db
      .$transaction(async (tx) => {
        const s = await tx.stack.findUniqueOrThrow({ where });
        if (s.busy || s.revision !== input.revision) throw conflict();
        const op = input.operation;
        if (s.provider === "aws" && op !== "validate" && !awsEnabled(s))
          throw new Failure(
            403,
            "No authorized AWS project, account and region. Validation only.",
          );
        if ("planId" in input) {
          const plan = current(
            s,
            await tx.stackRun.findUnique({
              where: { id: input.planId, stackId: s.id },
            }),
            op,
          );
          if (!(await approved(s, plan)))
            throw new Failure(
              403,
              "Separate operator authorization and cost review required for this AWS plan.",
            );
        }
        const status =
          op === "validate"
            ? "VALIDATING"
            : op === "destroy"
              ? "DESTROYING"
              : op === "apply"
                ? "APPLYING"
                : "PLANNING";
        const updated = await tx.stack.updateMany({
          where: {
            id: s.id,
            revision: s.revision,
            busy: false,
            readyPlan: s.readyPlan,
          },
          data: {
            busy: true,
            status,
            readyPlan: change(op) ? s.readyPlan : null,
          },
        });
        if (!updated.count) throw conflict();
        return tx.stackRun.create({
          data: {
            stackId: s.id,
            config: s.config!,
            revision: s.revision,
            operation: op,
            planId: "planId" in input ? input.planId : null,
          },
          select: { id: true },
        });
      })
      .catch((e) => {
        if (e.code === "P2002") throw conflict();
        throw e;
      });
    res.status(202).json(r);
  });
  api.delete("/:id", async (req, res) => {
    const where = owned(req.params.id, res.locals.user.id);
    const stack = await db.stack.findUniqueOrThrow({ where });
    if (
      stack.busy ||
      (stack.recorded as unknown[]).length ||
      (stack.status !== "DESTROYED" &&
        (await db.stackRun.count({
          where: { stackId: stack.id, operation: "apply" },
        })))
    )
      throw new Failure(
        409,
        "Complete a verified destroy before removing stack history.",
      );
    await db.stack.delete({
      where: { ...where, busy: false, updatedAt: stack.updatedAt },
    });
    res.sendStatus(204);
  });
  return api;
}
