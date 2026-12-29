import { cloud } from "./iac/routes";
import { labRoutes } from "./lab";
import { inventory } from "./inventory";
import { observability } from "./observability";
import { deploymentRoutes } from "./deployments";
import { origin, production } from "./config";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { parse } from "cookie";
import { randomBytes } from "node:crypto";
import { PrismaClient, Prisma } from "@prisma/client";
import { z } from "zod";
import { hash, matches, digest } from "./auth";
import { Failure, github, repository } from "./github";
export const db = new PrismaClient();
export const app = express();
const fields = { id: true, email: true, name: true, createdAt: true };
const cookie = production ? "__Host-forge" : "forge";
const options = {
  httpOnly: true,
  secure: production,
  sameSite: "lax" as const,
  path: "/",
};
const credentials = z.object({
  email: z.email().max(254).toLowerCase(),
  password: z
    .string()
    .min(10, "Use at least 10 characters for your password.")
    .max(128),
});
const name = z.string().trim().min(1, "Enter a name.").max(80);
const repoInput = z.object({ repositoryUrl: z.string().trim().max(300) });
const project = repoInput
  .extend({
    name,
    description: z.string().trim().max(2000).default(""),
    branch: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(
        /^(?![-/])(?!.*(\.\.|\/\/|@\{|\/\.|\.lock(?:\/|$)))(?!.*[./]$)[^\s~^:?*\[\\\x00-\x1f]+$/,
        "Enter a valid branch name.",
      ),
    framework: z.string().trim().min(1).max(60),
    importGithub: z.boolean().optional(),
  })
  .strict();
app.use(helmet(), (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.get("/health", (_, res) => res.json({ ok: true }));
app.get("/ready", async (_, res) => {
  await db.user.findFirst({ select: { id: true } });
  res.json({ ok: true });
});
const routes = deploymentRoutes(db);
app.use("/api/hooks", routes.hook);
app.use(
  "/api",
  (req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) && req.get("origin") !== origin)
      throw new Failure(403, "Request origin denied.");
    res.locals.digest = digest(parse(req.headers.cookie || "")[cookie] || "");
    next();
  },
  express.json({ limit: "24kb" }),
);
app.use(
  ["/api/register", "/api/login"],
  rateLimit({
    windowMs: 600000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again in ten minutes." },
  }),
);
app.post("/api/register", async (req, res) => {
  const data = credentials.extend({ name }).parse(req.body);
  res.status(201).json(
    await db.user.create({
      data: {
        name: data.name,
        email: data.email,
        passwordHash: await hash(data.password),
      },
      select: fields,
    }),
  );
});
app.post("/api/login", async (req, res) => {
  const data = credentials.parse(req.body);
  const user = await db.user.findUnique({ where: { email: data.email } });
  if (!(await matches(data.password, user?.passwordHash)) || !user)
    throw new Failure(401, "Incorrect email or password.");
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + 7 * 86400000);
  await db.$transaction([
    db.session.deleteMany({
      where: {
        OR: [{ digest: res.locals.digest }, { expiresAt: { lte: new Date() } }],
      },
    }),
    db.session.create({
      data: { userId: user.id, digest: digest(token), expiresAt: expires },
    }),
  ]);
  res.cookie(cookie, token, { ...options, expires }).json({
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  });
});
app.post("/api/logout", async (_, res) => {
  await db.session.deleteMany({ where: { digest: res.locals.digest } });
  res.clearCookie(cookie, options).sendStatus(204);
});
app.use("/api", async (_, res, next) => {
  const session = await db.session.findFirst({
    where: { digest: res.locals.digest, expiresAt: { gt: new Date() } },
    select: { user: { select: fields } },
  });
  if (!session) throw new Failure(401, "Sign in to continue.");
  res.locals.user = session.user;
  next();
});
app.get("/api/me", (_, res) => res.json(res.locals.user));
app.patch("/api/me", async (req, res) =>
  res.json(
    await db.user.update({
      where: { id: res.locals.user.id },
      data: z.object({ name }).strict().parse(req.body),
      select: fields,
    }),
  ),
);
app.post("/api/github", async (req, res) =>
  res.json(await github(repoInput.parse(req.body).repositoryUrl)),
);
app.use("/api/cloud", cloud(db));
app.use("/api", inventory(db));
app.use("/api", labRoutes(db));
app.use("/api", observability(db));
const path = "/api/projects";
app.use(path, routes.api);
const summary = {
  deployments: {
    select: { stage: true, role: true, condition: true },
    orderBy: { createdAt: "desc" as const },
  },
};
app.get(path, async (_, res) =>
  res.json(
    await db.project.findMany({
      where: { ownerId: res.locals.user.id },
      orderBy: { updatedAt: "desc" },
      include: summary,
    }),
  ),
);
app.post(path, async (req, res) => {
  const { importGithub, ...input } = project.parse(req.body);
  const source = importGithub
    ? await github(input.repositoryUrl)
    : repository(input.repositoryUrl);
  res.status(201).json(
    await db.project.create({
      data: {
        ...source,
        ...input,
        repositoryUrl: source.repositoryUrl,
        ownerId: res.locals.user.id,
      },
    }),
  );
});
const scope = (id: unknown, ownerId: string) => ({
  id: z.uuid().parse(id),
  ownerId,
});
app
  .route(path + "/:id")
  .get(async (req, res) =>
    res.json(
      await db.project.findUniqueOrThrow({
        include: summary,
        where: scope(req.params.id, res.locals.user.id),
      }),
    ),
  )
  .put(async (req, res) => {
    const where = scope(req.params.id, res.locals.user.id);
    const old = await db.project.findUniqueOrThrow({ where });
    if (old.labApprovedAt)
      throw new Failure(409, "Operator-managed disposable project.");
    const input = project.omit({ importGithub: true }).parse(req.body);
    const repo = repository(input.repositoryUrl);
    const reset =
      old.repositoryUrl === repo.repositoryUrl
        ? {}
        : {
            language: null,
            visibility: null,
            repositoryUpdatedAt: null,
            defaultBranch: null,
          };
    res.json(
      await db.project.update({ where, data: { ...input, ...repo, ...reset } }),
    );
  })
  .delete(async (req, res) => {
    const where = scope(req.params.id, res.locals.user.id);
    await db.$transaction(async (tx) => {
      // Serialize with build, lifecycle and experiment submissions.
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${where.id}::uuid FOR UPDATE`;
      await tx.project.findUniqueOrThrow({ where, select: { id: true } });
      if (await tx.stack.count({ where: { projectId: where.id } }))
        throw new Failure(
          409,
          "Remove infrastructure stacks before deleting this project.",
        );
      if (
        await tx.experiment.count({ where: { projectId: where.id, slot: 1 } })
      )
        throw new Failure(409, "Wait for the current experiment to finish.");
      if (
        await tx.deployment.count({
          where: {
            projectId: where.id,
            OR: [
              { action: { not: null } },
              { container: { not: null } },
              { image: { not: null } },
              {
                stage: {
                  in: [
                    "QUEUED",
                    "CLONING",
                    "BUILDING",
                    "STARTING",
                    "HEALTH_CHECKING",
                    "RUNNING",
                  ],
                },
              },
            ],
          },
        })
      )
        throw new Failure(
          409,
          "Wait for pending deployments, then stop and remove all releases before deleting this project.",
        );
      await tx.project.delete({ where });
    });
    res.sendStatus(204);
  });
const errors: ErrorRequestHandler = (e, _req, res, _next) => {
  if (res.headersSent) return _next(e);
  if (e instanceof z.ZodError)
    return res.status(400).json({ error: e.issues[0].message });
  if (e instanceof Failure)
    return res.status(e.status).json({ error: e.message });
  if (e.code === "P2002")
    return res.status(409).json({ error: "Email already registered." });
  if (e.code === "P2025")
    return res.status(404).json({ error: "Project not found." });
  if (e.status >= 400 && e.status < 500)
    return res.status(e.status).json({ error: "Invalid request body." });
  if (
    e instanceof Prisma.PrismaClientInitializationError ||
    /^P10|^P2024/.test(e.code)
  )
    return res
      .status(503)
      .json({ error: "Database unavailable. Try again shortly." });
  console.error("Request failed", e.name);
  res.status(500).json({ error: "Unable to complete request." });
};
app.use(errors);
