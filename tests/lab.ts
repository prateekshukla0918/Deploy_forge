import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import request from "supertest";
import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import { prepareLab } from "../apps/api/src/lab-provision";
import { jobs, demo } from "../apps/api/src/engine";
import { sleep, db as runtime } from "../apps/api/src/runtime";
import type { LabReport } from "@deployforge/shared";
const user = request.agent(app),
  other = request.agent(app),
  token = randomUUID(),
  email = token + "@example.invalid";
const post = (url: string, data: object = {}, client = user) =>
  client
    .post("/api/" + url)
    .set("Origin", origin)
    .send(data);
const start = () =>
  spawn(process.execPath, ["apps/api/dist/worker.js"], { stdio: "inherit" });
let worker = start(),
  projectId = "";
const wait = async (test: () => Promise<boolean>, timeout = 115000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await sleep(450);
  }
  throw Error("Timeout waiting for lab");
};
async function main() {
  for (const [i, client] of [user, other].entries()) {
    const data = {
      email: i ? "other" + email : email,
      name: "Lab test",
      password: token,
    };
    await post("register", data, client).expect(201);
    await post("login", data, client).expect(200);
  }
  const regular = (
    await post("projects", {
      name: "Unapproved",
      branch: "main",
      framework: "Node",
      repositoryUrl: demo,
    }).expect(201)
  ).body;
  const p = await prepareLab(email);
  projectId = p.id;
  console.log("Disposable project", projectId);
  const input = { kind: "terminate", seconds: 12, projectId, confirm: true };
  await request(app).get("/api/lab").expect(401);
  await post("lab", input, other).expect(404);
  await post("lab", { ...input, projectId: regular.id }).expect(409);
  for (const change of [
    { kind: "exec" },
    { seconds: 90 },
    { confirm: false },
    { container: "arbitrary" },
    { target: "https://example.invalid" },
    { projectId: "f".repeat(64) },
  ])
    await post("lab", { ...input, ...change }).expect(400);
  const active = () =>
    db.deployment.findFirstOrThrow({ where: { projectId, role: "ACTIVE" } });
  let failures = 0;
  mkdirSync(".local/lab-results", { recursive: true });
  for (const mode of (
    process.env.LAB_CASES ??
    "terminate,cpu,memory,latency,deployment,missing,unhealthy,cancel,interrupt"
  ).split(",")) {
    const kind = mode === "cancel" || mode === "interrupt" ? "latency" : mode;
    const before = await active();
    const r = await post("lab", {
      ...input,
      kind,
      seconds: mode === "interrupt" ? 20 : 12,
    });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const path = "lab/" + r.body.id;
    console.log("Starting", mode, r.body.id);
    await other.get("/api/" + path).expect(404);
    await post(path + "/cancel", {}, other).expect(404);
    await post("lab", input).expect(409);
    await post(
      "projects/" + projectId + "/deployments/" + before.id + "/stop",
    ).expect(409);
    if (["cancel", "interrupt"].includes(mode)) {
      await wait(async () => {
        const e = (await user.get("/api/" + path)).body as LabReport;
        return e.state === "RUNNING" && e.stats.Fault.failed > 0;
      });
      if (mode === "cancel") await post(path + "/cancel").expect(204);
      else {
        const dead = once(worker, "exit");
        worker.kill("SIGKILL");
        await dead;
        await sleep(800);
        worker = start();
      }
    }
    await wait(
      async () =>
        !!(await db.experiment.findUniqueOrThrow({ where: { id: r.body.id } }))
          .endedAt,
    );
    const report = (await user.get("/api/" + path).expect(200))
      .body as LabReport;
    writeFileSync(
      ".local/lab-results/" + mode + ".json",
      JSON.stringify(report, null, 2),
    );
    console.log(
      mode,
      report.state,
      report.outcome,
      JSON.stringify({
        all: report.stats.All,
        baseline: report.stats.Baseline,
        fault: report.stats.Fault,
        after: report.stats.After,
        det: report.detectionMs,
        rec: report.recoveryMs,
        down: report.downtimeMs,
        attempts: report.attempts,
        alerts: report.alerts.map((a) => a.metric),
        alertMs: report.alertMs,
      }),
    );
    if (
      report.state !==
      (mode === "cancel"
        ? "CANCELLED"
        : mode === "interrupt"
          ? "FAILED"
          : "COMPLETED")
    ) {
      failures++;
      console.error(report.timeline);
    }
    if (mode === "interrupt") assert.match(report.outcome!, /interrupted/);
    assert.equal((await active()).condition, "HEALTHY");
    if (mode === "missing")
      assert.notEqual((await active()).container, before.container);
    if (mode === "terminate")
      assert.equal((await active()).container, before.container);
    if (mode === "unhealthy") assert.notEqual((await active()).id, before.id);
    if (report.incident) {
      const route = "incidents/" + report.incident.id;
      await other.get("/api/" + route).expect(404);
      await post(route + "/acknowledge", {}, other).expect(404);
      await post(route + "/acknowledge").expect(204);
      await post(route + "/resolve").expect(204);
      assert.equal((await user.get("/api/" + route)).body.status, "RESOLVED");
    }
  }
  assert.equal(failures, 0);
}
async function cleanup() {
  if (projectId) {
    const idle = async () =>
      !(await db.deployment.count({
        where: { projectId, action: { not: null } },
      }));
    await db.experiment.updateMany({
      where: { projectId, slot: 1 },
      data: { cancelled: true },
    });
    await wait(
      async () =>
        !(await db.experiment.count({ where: { projectId, slot: 1 } })) &&
        (await idle()),
    );
    for (const d of await db.deployment.findMany({ where: { projectId } })) {
      for (const cmd of d.role === "ACTIVE"
        ? ["stop", "remove"]
        : d.container || d.image
          ? ["remove"]
          : []) {
        await post(
          "projects/" + projectId + "/deployments/" + d.id + "/" + cmd,
        ).expect(204);
        await wait(idle);
      }
    }
    assert.equal(
      await db.deployment.count({
        where: { projectId, container: { not: null } },
      }),
      0,
    );
  }
  await db.user.deleteMany({
    where: { email: { in: [email, "other" + email] } },
  });
}
main()
  .finally(cleanup)
  .then(() => console.log("PASS lab and cleanup"))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    worker.kill("SIGTERM");
    await jobs().close();
    await db.$disconnect();
    await runtime.$disconnect();
  });
