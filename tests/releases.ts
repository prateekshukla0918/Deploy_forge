import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import request from "supertest";
import { setTimeout as sleep } from "node:timers/promises";
import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import { demo, jobs } from "../apps/api/src/engine";
import { stable, switchRoute } from "../apps/api/src/gateway";
import { owned, docker, db as runtime } from "../apps/api/src/runtime";
import type { Deployment } from "@prisma/client";
const agent = request.agent(app),
  other = request.agent(app),
  uid = randomUUID();
const post = (path: string, data: object = {}, who = agent) =>
  who
    .post("/api/" + path)
    .set("Origin", origin)
    .send(data);
const start = () =>
  spawn(process.execPath, ["apps/api/dist/worker.js"], { stdio: "inherit" });
let worker = start();
const config = {
  interval: 1,
  successes: 2,
  failures: 2,
  stabilize: 5,
  startup: 4,
};
async function until(id: string, predicate: (d: Deployment) => boolean) {
  for (let i = 0; i < 350; i++) {
    const d = await db.deployment.findUniqueOrThrow({ where: { id } });
    if (predicate(d)) return d;
    if (i === 349) console.log(id, d.stage, d.phase, d.action, d.failure);
    await sleep(200);
  }
  throw Error("Timed out " + id);
}
const done = (id: string) => until(id, (d) => !d.action);
async function main() {
  for (const [i, who] of [agent, other].entries()) {
    const data = {
      name: "Release test",
      email: i + uid + "@example.invalid",
      password: uid,
    };
    await post("register", data, who).expect(201);
    await post("login", data, who).expect(200);
  }
  const project = (
    await post("projects", {
      repositoryUrl: demo,
      branch: "main",
      name: "Gateway " + uid,
      framework: "Node",
    }).expect(201)
  ).body;
  const path = "projects/" + project.id + "/deployments",
    url = stable(project.id);
  const build = (v: number) =>
    post(path, {
      config,
      branch: "main",
      sha: readFileSync(".local/version-" + v + ".sha", "utf8").trim(),
    });
  const launch = async (v: number) =>
    (await build(v).expect(202)).body.id as string;
  const get = async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
    const body = await res.text();
    return {
      code: res.status,
      version: Number(body.match(/Version (\d)/)?.[1]),
      time: Date.now(),
    };
  };
  const one = await done(await launch(1));
  console.log("Initial", url, one.phase, one.failure);
  assert.equal((await get()).version, 1);
  const ws = await new Promise<string>((resolve, reject) => {
    const socket = new WebSocket(url.replace("http:", "ws:"));
    socket.onmessage = (e) => resolve(e.data);
    socket.onerror = () => reject(Error("WebSocket failed"));
  });
  assert.equal(ws, "Version 1");
  const samples: Awaited<ReturnType<typeof get>>[] = [];
  let sampling = true;
  const loop = (async () => {
    while (sampling) {
      samples.push(
        await get().catch(() => ({ code: 0, version: 0, time: Date.now() })),
      );
      await sleep(100);
    }
  })();
  const id = await launch(2);
  await build(2).expect(409);
  const two = await done(id);
  sampling = false;
  await loop;
  const failed = samples.filter((s) => s.code !== 200);
  const first2 = samples.find((s) => s.version === 2)!;
  console.log(
    "Switch",
    samples.length,
    "samples",
    failed.length,
    "failures",
    samples.filter((s) => s.version === 1).length,
    "V1",
    samples.filter((s) => s.version === 2).length,
    "V2",
    first2?.time - samples[0].time,
    "ms to switch",
  );
  assert(
    first2 &&
      samples[0].version === 1 &&
      samples.every((s) =>
        s.time >= first2.time ? s.version === 2 : s.version === 1,
      ),
  );
  assert.equal(failed.length, 0);
  assert.equal(two.phase, "STABLE");
  const three = await done(await launch(3));
  assert.equal(three.phase, "REJECTED");
  assert.equal((await get()).version, 2);
  console.log("Rejected V3", three.failure);
  await assert.rejects(switchRoute(project.id, two, async () => {}, true));
  assert.equal((await get()).version, 2);
  console.log("Invalid configuration restored V2");
  const four = await launch(4);
  await until(four, (d) => d.role === "ACTIVE");
  assert.equal((await get()).version, 4);
  const errors: number[] = [];
  let recovered = 0;
  for (let i = 0; i < 400; i++) {
    const sample = await get().catch(() => ({
      time: Date.now(),
      code: 0,
      version: 0,
    }));
    if (sample.code !== 200) errors.push(sample.time);
    if (sample.code === 200 && sample.version === 2) {
      recovered = sample.time;
      break;
    }
    await sleep(100);
  }
  const rolled = await done(two.id);
  const incident = await done(four);
  console.log(
    "Rollback",
    incident.phase,
    "detection ms",
    incident.incidentAt!.getTime() - errors[0],
    "controller recovery ms",
    rolled.recoveryMs,
    "observed interruption ms",
    recovered - errors[0],
    "failed probes",
    errors.length,
  );
  assert.equal(incident.phase, "ROLLED_BACK");
  assert(recovered && errors.length);
  await other.get("/api/" + path).expect(404);
  for (const command of ["rollback", "stop", "promote"])
    await post(path + "/" + one.id + "/" + command, {}, other).expect(404);
  await post(path + "/" + one.id + "/rollback").expect(204);
  await post(path + "/" + one.id + "/rollback").expect(409);
  await until(one.id, (d) => d.phase === "STABILIZING");
  worker.kill("SIGKILL");
  await sleep(800);
  assert.equal((await get()).version, 1);
  worker = start();
  assert.equal((await done(one.id)).phase, "STABLE");
  console.log("Manual V1 and stabilization restart verified");
  const standby = await db.deployment.findUniqueOrThrow({
    where: { id: two.id },
  });
  assert.equal(standby.role, "PREVIOUS");
  assert.equal(await owned(two.id), standby.container);
  await docker("rm", standby.container!);
  await post(path + "/" + two.id + "/rollback").expect(204);
  assert.equal((await done(two.id)).phase, "STABLE");
  assert.equal((await get()).version, 2);
  console.log("Recreated V2 from recorded image");
  const fallback = await db.deployment.findUniqueOrThrow({
    where: { id: one.id },
  });
  assert.equal(fallback.role, "PREVIOUS");
  assert.equal(await owned(one.id), fallback.container);
  await docker("rm", fallback.container!);
  await docker("rmi", "deployforge-" + one.id + ":local");
  await post(path + "/" + one.id + "/rollback").expect(204);
  assert.equal((await done(one.id)).rollback, "FAILED");
  assert.equal((await get()).version, 2);
  console.log("Missing target rejected, V2 still serving");
  await post(path + "/" + two.id + "/stop").expect(204);
  await done(two.id);
  await post(path + "/" + two.id + "/remove").expect(204);
  await done(two.id);
  await sleep(1300);
  for (const id of [one.id, two.id, three.id, four])
    assert.equal(await owned(id), null);
  assert.equal((await get()).code, 404);
  const lone = await launch(4);
  const unavailable = await done(lone);
  assert.equal(unavailable.condition, "UNAVAILABLE");
  assert.equal(unavailable.rollback, "UNAVAILABLE");
  await post(path + "/" + lone + "/stop").expect(204);
  await done(lone);
  await post(path + "/" + lone + "/remove").expect(204);
  await done(lone);
  console.log("No fallback correctly marked unavailable");
  await db.user.deleteMany({
    where: {
      email: { in: ["0", "1"].map((i) => i + uid + "@example.invalid") },
    },
  });
  console.log("PASS managed cleanup, owner checks, gateway and WebSocket");
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    worker.kill("SIGTERM");
    await jobs().close();
    await db.$disconnect();
    await runtime.$disconnect();
    process.exit(process.exitCode ?? 0);
  });
