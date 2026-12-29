// Operator test. Stop the dedicated worker and Compose Redis before running.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import request from "supertest";
import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import { demo, fixture, jobs, latest } from "../apps/api/src/engine";
const email = randomUUID() + "@example.com",
  password = randomUUID(),
  agent = request.agent(app);
const post = (path: string, data: object) =>
  agent
    .post("/api/" + path)
    .set("Origin", origin)
    .send(data);
const git = (args: string[], input = "") =>
  execFileSync("git", ["-C", fixture, ...args], {
    input,
    encoding: "utf8",
  }).trim();
const branch = "invalid-" + randomUUID();
let worker: ChildProcess | undefined;
const start = () =>
  spawn(process.execPath, ["apps/api/dist/worker.js"], {
    stdio: "inherit",
    env: process.env,
  });
async function until(id: string, stage: string) {
  for (let i = 0; i < 400; i++) {
    const row = await db.deployment.findUniqueOrThrow({ where: { id } });
    if (row.stage === stage) return row;
    await wait(200);
  }
  throw Error("Timed out waiting for " + stage);
}
async function main() {
  const credentials = { name: "Recovery test", email, password };
  await post("register", credentials).expect(201);
  await post("login", credentials).expect(200);
  const p = (
    await post("projects", {
      name: "Recovery",
      branch: "main",
      repositoryUrl: demo,
      framework: "Node",
    }).expect(201)
  ).body;
  const path = "projects/" + p.id + "/deployments";
  const commit = await latest(demo, "main");
  const row = (
    await post(path, {
      branch: "main",
      config: { path: "/bad", startup: 6 },
    }).expect(202)
  ).body;
  await wait(1500);
  assert.equal(
    (await db.deployment.findUniqueOrThrow({ where: { id: row.id } })).stage,
    "QUEUED",
  );
  console.log("Request persisted. Start dedicated Redis now.");
  const blob = git(["hash-object", "-w", "--stdin"], "INVALID command\n");
  const tree = git(["mktree"], "100644 blob " + blob + "\tDockerfile\n");
  const invalid = git([
    "-c",
    "user.name=Demo",
    "-c",
    "user.email=test@example.invalid",
    "commit-tree",
    tree,
    "-m",
    "Invalid Dockerfile",
  ]);
  git(["update-ref", "refs/heads/" + branch, invalid]);
  process.env.TRUSTED_REPOS +=
    ",deployforge-local/demo@absent,deployforge-local/demo@" + branch;
  worker = start();
  await until(row.id, "HEALTH_CHECKING");
  worker.kill("SIGKILL");
  await wait(700);
  worker = start();
  await until(row.id, "FAILED");
  assert(
    await db.deploymentLog.count({
      where: { deploymentId: row.id, message: "Recovering interrupted build" },
    }),
  );
  console.log("Stalled build recovered after worker kill");
  for (const [ref, sha, error] of [
    ["absent", commit, "git clone failed"],
    [branch, invalid, "docker build failed"],
  ]) {
    const run = (await post(path, { branch: ref, sha, config: {} }).expect(202))
      .body;
    const failed = await until(run.id, "FAILED");
    assert.equal(failed.failure, error);
    console.log(error, "verified");
  }
  await db.user.delete({ where: { email } });
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    worker?.kill("SIGTERM");
    git(["update-ref", "-d", "refs/heads/" + branch]);
    await db.$disconnect();
    await jobs().close();
  });
