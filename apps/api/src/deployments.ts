import { lockProject } from "./lab-fixture";
import { requireCapacity } from "./inventory";
import { isDeepStrictEqual } from "node:util";
import express, { Router } from "express";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  type Deployment,
  type PrismaClient,
  type Project,
} from "@prisma/client";
import { Failure } from "./github";
import {
  enqueue,
  input,
  latest,
  open,
  seal,
  sha,
  trusted,
  settings,
} from "./engine";
const conflict = () =>
  new Failure(409, "Deployment already active or operation unavailable.");
export function visible(d: Deployment) {
  const { encrypted, ...data } = d;
  void encrypted;
  return data;
}
export function deploymentRoutes(db: PrismaClient) {
  async function submit(
    p: Project,
    data: z.infer<typeof input>,
    trigger: string,
    delivery?: string,
    encrypted?: string,
    expectedActive?: string,
  ) {
    trusted(p.repositoryUrl, data.branch);
    const commit = data.sha ?? (await latest(p.repositoryUrl, data.branch));
    const d = await db
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${p.id}::uuid FOR UPDATE`;
        const current = await tx.project.findUniqueOrThrow({
          where: { id: p.id },
        });
        if (
          current.labApprovedAt ||
          current.repositoryUrl !== p.repositoryUrl ||
          current.branch !== p.branch
        )
          throw conflict();
        const active = await tx.deployment.findFirst({
          where: {
            projectId: p.id,
            stage: "RUNNING",
            role: "ACTIVE",
            sha: commit,
            branch: data.branch,
            repository: p.repositoryUrl,
          },
        });
        if (expectedActive && (active?.id !== expectedActive || active.action))
          throw conflict();
        if (
          active &&
          trigger !== "retry" &&
          isDeepStrictEqual(settings.parse(active.config), data.config) &&
          isDeepStrictEqual(
            open(active.encrypted, p.id),
            encrypted ? open(encrypted, p.id) : data.env,
          )
        )
          throw conflict();
        return tx.deployment.create({
          data: {
            projectId: p.id,
            jobId: randomUUID(),
            repository: p.repositoryUrl,
            branch: data.branch,
            sha: commit,
            config: data.config,
            encrypted: encrypted ?? seal(data.env, p.id),
            trigger,
            delivery,
            action: "build",
          },
        });
      })
      .catch((e) => {
        if (e.code === "P2002") throw conflict();
        throw e;
      });
    void enqueue(d.id, d.jobId).catch(() => {});
    return visible(d);
  }
  const hook = Router();
  hook.post(
    "/:id",
    express.raw({ type: "application/json", limit: "1mb" }),
    async (req, res) => {
      const key = process.env.WEBHOOK_SECRET,
        sig = req.get("x-hub-signature-256") || "";
      if (
        !key ||
        key.length < 32 ||
        !Buffer.isBuffer(req.body) ||
        !/^sha256=[a-f0-9]{64}$/.test(sig) ||
        !timingSafeEqual(
          Buffer.from(sig.slice(7), "hex"),
          createHmac("sha256", key).update(req.body).digest(),
        )
      )
        throw new Failure(403, "Signature rejected.");
      if (req.get("x-github-event") !== "push")
        throw new Failure(400, "Push events only.");
      const delivery = z.uuid().parse(req.get("x-github-delivery"));
      if (await db.deployment.findUnique({ where: { delivery } }))
        throw conflict();
      const p = await db.project.findUniqueOrThrow({
        where: { id: z.uuid().parse(req.params.id) },
      });
      let body;
      try {
        body = JSON.parse(req.body.toString());
      } catch {
        throw new Failure(400, "Invalid webhook.");
      }
      if (
        body?.repository?.full_name !== trusted(p.repositoryUrl, p.branch) ||
        body.ref !== "refs/heads/" + p.branch ||
        body.deleted ||
        body.repository.private !== false
      )
        throw new Failure(403, "Push target rejected.");
      const commit = sha.parse(body.after);
      if (commit !== (await latest(p.repositoryUrl, p.branch)))
        throw new Failure(409, "Push is no longer current.");
      const prior = await db.deployment.findFirst({
        where: {
          projectId: p.id,
          repository: p.repositoryUrl,
          branch: p.branch,
          stage: "RUNNING",
          role: "ACTIVE",
        },
      });
      const result = await submit(
        p,
        input.parse({
          branch: p.branch,
          sha: commit,
          config: prior?.config ?? {},
        }),
        "push",
        delivery,
        prior?.encrypted,
      );
      res.status(202).json({ id: result.id });
    },
  );
  const api = Router();
  api.use("/:project/deployments", async (req, res, next) => {
    res.locals.project = await db.project.findUniqueOrThrow({
      where: {
        id: z.uuid().parse(req.params.project),
        ownerId: res.locals.user.id,
      },
    });
    next();
  });
  const base = "/:project/deployments";
  api.get(base, async (_, res) => {
    const rows = await db.deployment.findMany({
      where: { projectId: res.locals.project.id },
      orderBy: { createdAt: "desc" },
      include: { events: { orderBy: { id: "desc" }, take: 40 } },
    });
    res.json(rows.map(visible));
  });
  api.post(base + "/resolve", async (req, res) =>
    res.json({
      sha: await latest(res.locals.project.repositoryUrl, req.body?.branch),
    }),
  );
  api.post(base, async (req, res) =>
    res
      .status(202)
      .json(await submit(res.locals.project, input.parse(req.body), "manual")),
  );
  api.use(base + "/:deployment", async (req, res, next) => {
    res.locals.run = await db.deployment.findUniqueOrThrow({
      where: {
        id: z.uuid().parse(req.params.deployment),
        projectId: res.locals.project.id,
      },
    });
    next();
  });
  api.get(base + "/:deployment", (_, res) => res.json(visible(res.locals.run)));
  api.post(base + "/:deployment/:command", async (req, res) => {
    const d: Deployment = res.locals.run,
      action = String(req.params.command);
    if (
      action === "retry" &&
      d.stage === "FAILED" &&
      !d.action &&
      d.repository === res.locals.project.repositoryUrl
    ) {
      res
        .status(202)
        .json(
          await submit(
            res.locals.project,
            input.parse({ branch: d.branch, sha: d.sha, config: d.config }),
            "retry",
            undefined,
            d.encrypted,
          ),
        );
      return;
    }
    if (action === "resize") {
      if (
        d.role !== "ACTIVE" ||
        d.action ||
        d.stage !== "RUNNING" ||
        d.repository !== res.locals.project.repositoryUrl
      )
        throw conflict();
      const limits = z
        .object({
          cpu: settings.shape.cpu.removeDefault(),
          memory: settings.shape.memory.removeDefault(),
        })
        .strict()
        .parse(req.body);
      await requireCapacity(db, d.projectId, limits.cpu, limits.memory);
      res.status(202).json(
        await submit(
          res.locals.project,
          input.parse({
            branch: d.branch,
            sha: d.sha,
            config: { ...settings.parse(d.config), ...limits },
          }),
          "limits",
          undefined,
          d.encrypted,
          d.id,
        ),
      );
      return;
    }
    if (
      res.locals.project.labApprovedAt &&
      !["stop", "restart", "remove", "reboot"].includes(action)
    )
      throw conflict();
    const where = {
      id: d.id,
      action: d.action,
      stage: d.stage,
      jobId: d.jobId,
    };
    if (
      action === "cancel" &&
      d.action === "build" &&
      d.role === "CANDIDATE" &&
      d.phase !== "SWITCHING"
    ) {
      await db.deployment.update({ where, data: { cancelled: true } });
    } else {
      if (
        d.action ||
        !(
          ((action === "stop" || action === "reboot") &&
            d.stage === "RUNNING" &&
            d.role === "ACTIVE") ||
          (action === "rollback" &&
            d.role === "PREVIOUS" &&
            d.stage === "STOPPED" &&
            d.image &&
            d.repository === res.locals.project.repositoryUrl) ||
          (action === "restart" &&
            d.role === "RETIRED" &&
            d.stage === "STOPPED" &&
            d.container) ||
          (action === "remove" &&
            ["FAILED", "STOPPED", "CANCELLED"].includes(d.stage))
        )
      )
        throw conflict();
      if (action === "restart" || action === "rollback" || action === "reboot")
        trusted(d.repository, d.branch);
      const jobId = randomUUID();
      await db
        .$transaction(async (tx) => {
          await lockProject(tx, d.projectId);
          await tx.deployment.update({
            where: { ...where, role: d.role },
            data: {
              action,
              jobId,
              ...(action === "rollback"
                ? {
                    incidentAt: new Date(),
                    rollback: "PENDING",
                    reason: "Owner requested rollback",
                  }
                : {}),
            },
          });
        })
        .catch((e) => {
          if (e.code === "P2002") throw conflict();
          throw e;
        });
      void enqueue(d.id, jobId).catch(() => {});
    }
    res.sendStatus(204);
  });
  api.get(base + "/:deployment/logs", async (req, res) => {
    const id = res.locals.run.id;
    let cursor = z.coerce
      .number()
      .int()
      .nonnegative()
      .parse(req.get("last-event-id") || 0);
    const read = () =>
      db.deploymentLog.findMany({
        where: { deploymentId: id, id: { gt: cursor } },
        orderBy: { id: "asc" },
      });
    if (req.query.download === "1") {
      res
        .attachment("deployforge-" + id + ".log")
        .send(
          (await read())
            .map((l) =>
              [l.time.toISOString(), l.source, l.level, l.message].join(" "),
            )
            .join("\n"),
        );
      return;
    }
    res.set({
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
      "Cache-Control": "no-cache, no-transform",
    });
    res.flushHeaders();
    while (!res.destroyed) {
      const session = await db.session.findFirst({
        where: {
          digest: res.locals.digest,
          expiresAt: { gt: new Date() },
          user: {
            projects: {
              some: {
                id: res.locals.project.id,
                deployments: { some: { id } },
              },
            },
          },
        },
      });
      if (!session) break;
      for (const l of await read()) {
        cursor = l.id;
        if (!res.write("id: " + l.id + "\ndata: " + JSON.stringify(l) + "\n\n"))
          break;
      }
      res.write(": keepalive\n\n");
      await new Promise((r) => setTimeout(r, 1000));
    }
    res.end();
  });
  return { api, hook };
}
