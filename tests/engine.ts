import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import request from "supertest";
import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import { demo, jobs, latest } from "../apps/api/src/engine";
const email = randomUUID() + "@example.com",
  password = randomUUID();
const client = request.agent(app);
const post = (path: string, data: object = {}) =>
  client
    .post("/api/" + path)
    .set("Origin", origin)
    .send(data);
async function main() {
  await post("register", { name: "Engine test", email, password }).expect(201);
  await post("login", { email, password }).expect(200);
  const p = (
    await post("projects", {
      repositoryUrl: demo,
      branch: "main",
      framework: "Node",
      name: "Docker demo",
    }).expect(201)
  ).body;
  const path = "projects/" + p.id + "/deployments";
  const commit = await latest(demo, "main");
  const payload = {
    branch: "main",
    sha: commit,
    config: { startup: 12 },
    env: { DEMO_PASSWORD: randomUUID() },
  };
  async function until(id: string, stage: string) {
    for (let i = 0; i < 150; i++) {
      const d = await db.deployment.findUniqueOrThrow({ where: { id } });
      if (d.stage === stage && !d.action) return d;
      if (!d.action && d.stage === "FAILED") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    console.log(
      (
        await db.deploymentLog.findMany({
          where: { deploymentId: id },
          take: 20,
          orderBy: { id: "desc" },
        })
      ).map((r) => r.message),
    );
    throw Error("Did not reach " + stage + " " + id);
  }
  await post(path, { ...payload, branch: "unapproved" }).expect(403);
  await post(path, { ...payload, config: { port: 0 } }).expect(400);
  const run = (await post(path, payload).expect(202)).body;
  const blockedDelete = () =>
    client
      .delete("/api/projects/" + p.id)
      .set("Origin", origin)
      .expect(409);
  await blockedDelete();
  console.log("Queued", run.id);
  assert(!JSON.stringify(run).includes(payload.env.DEMO_PASSWORD));
  await post(path, payload).expect(409);
  const d = await until(run.id, "RUNNING");
  await blockedDelete();
  console.log("Healthy", d.url);
  await post(path, payload).expect(409);
  assert(!d.encrypted.includes(payload.env.DEMO_PASSWORD));
  assert.match(await (await fetch(d.url!)).text(), /DeployForge demo/);
  if (process.env.KEEP_DEMO) return;
  const bad = (
    await post(path, {
      ...payload,
      config: { path: "/bad", startup: 3 },
    }).expect(202)
  ).body;
  await until(bad.id, "FAILED");
  assert((await fetch(d.url!)).ok);
  const retry = (await post(path + "/" + bad.id + "/retry").expect(202)).body;
  await post(path + "/" + retry.id + "/cancel").expect(204);
  await until(retry.id, "CANCELLED");
  const attacker = request.agent(app);
  await attacker
    .post("/api/login")
    .set("Origin", origin)
    .send({ email, password })
    .expect(200);
  await client.post("/api/logout").set("Origin", origin).expect(204);
  await client.get("/api/" + path + "/" + run.id + "/logs").expect(401);
  await post("register", {
    name: "Other",
    email: "other" + email,
    password,
  }).expect(201);
  await post("login", { email: "other" + email, password }).expect(200);
  await client.get("/api/" + path + "/" + run.id + "/logs").expect(404);
  await post(path + "/" + run.id + "/stop").expect(404);
  await post("login", { email, password }).expect(200);
  const logs = await client
    .get("/api/" + path + "/" + run.id + "/logs?download=1")
    .expect(200);
  assert.match(logs.text, /Demo listening/);
  assert(!logs.text.includes(payload.env.DEMO_PASSWORD));
  await post(path + "/" + run.id + "/stop").expect(204);
  await until(run.id, "STOPPED");
  await blockedDelete();
  await post(path + "/" + run.id + "/restart").expect(204);
  await until(run.id, "RUNNING");
  await post(path + "/" + run.id + "/stop").expect(204);
  await until(run.id, "STOPPED");
  await post(path + "/" + run.id + "/remove").expect(204);
  assert.equal((await until(run.id, "STOPPED")).container, null);
  const delivery = randomUUID();
  const hook = (ref: string, secret: string) => {
    const body = JSON.stringify({
      ref,
      repository: { full_name: "deployforge-local/demo", private: false },
      after: commit,
    });
    return client
      .post("/api/hooks/" + p.id)
      .set("Content-Type", "application/json")
      .set("X-GitHub-Event", "push")
      .set("X-GitHub-Delivery", delivery)
      .set(
        "X-Hub-Signature-256",
        "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
      )
      .send(body);
  };
  await hook("refs/heads/main", "invalid").expect(403);
  await hook("refs/heads/other", process.env.WEBHOOK_SECRET!).expect(403);
  const push = await hook(
    "refs/heads/main",
    process.env.WEBHOOK_SECRET!,
  ).expect(202);
  await hook("refs/heads/main", process.env.WEBHOOK_SECRET!).expect(409);
  await post(path + "/" + push.body.id + "/cancel").expect(204);
  await until(push.body.id, "CANCELLED");
  await client
    .delete("/api/projects/" + p.id)
    .set("Origin", origin)
    .expect(204);
  await db.user.deleteMany({
    where: { email: { in: [email, "other" + email] } },
  });
  console.log("Deployment integration passed");
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await jobs().close();
    await db.$disconnect();
  });
