import { randomUUID } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  statSync,
  appendFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import request from "supertest";
import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import { demo } from "../apps/api/src/engine";
import { defaults, generate, graph } from "../apps/api/src/iac/templates";
import { root } from "../apps/api/src/iac/policy";
import { inspectLocal } from "../apps/api/src/iac/plan";
import { docker, sleep } from "../apps/api/src/runtime";
const user = request.agent(app),
  other = request.agent(app),
  token = randomUUID(),
  email = token + "@example.invalid";
const post = (path: string, data: object, who = user) =>
  who
    .post("/api/" + path)
    .set("Origin", origin)
    .send(data);
function rejectedFixtures() {
  const dir = mkdtempSync(join(root, "negative-"));
  try {
    const cli = (args: string[]) =>
      spawnSync(join(root, "bin/terraform"), args, {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          CHECKPOINT_DISABLE: "1",
          TF_CLI_CONFIG_FILE: join(dir, "test.tfrc"),
        },
        encoding: "utf8",
        timeout: 20000,
      });
    writeFileSync(join(dir, "main.tf"), 'resource "docker_network" "broken" {');
    const invalid = cli(["validate", "-no-color"]);
    assert.equal(invalid.status, 1);
    assert.match(
      invalid.stderr,
      /Unclosed|Missing closing|Argument or block definition/,
    );
    const files = generate(defaults.local, randomUUID(), randomUUID());
    mkdirSync(join(dir, "image"));
    for (const [name, v] of Object.entries(files))
      writeFileSync(join(dir, name), v);
    writeFileSync(
      join(dir, "test.tfrc"),
      "provider_installation {\n filesystem_mirror {\n path = " +
        JSON.stringify(join(root, "cache")) +
        "\n }\n}",
    );
    const lock = readFileSync("terraform/.terraform.lock.hcl", "utf8")
      .split("\n\n")
      .find((s) => s.includes("kreuzwerker/docker"))!;
    writeFileSync(join(dir, ".terraform.lock.hcl"), lock);
    const init = cli([
      "init",
      "-input=false",
      "-no-color",
      "-lockfile=readonly",
    ]);
    assert.equal(init.status, 0, init.stderr);
    writeFileSync(
      join(dir, "providers.tf"),
      files["providers.tf"].replace(
        /host = .+/,
        'host = "unix://' + join(dir, "no-daemon.sock") + '"',
      ),
    );
    const rejected = cli(["plan", "-input=false", "-no-color"]);
    assert.equal(rejected.status, 1);
    assert.match(
      rejected.stderr,
      /Docker daemon|docker server|no-daemon.sock/i,
    );
    writeFileSync(join(dir, "providers.tf"), files["providers.tf"]);
    assert.equal(cli(["plan", "-input=false", "-no-color"]).status, 0);
    console.log(
      "Invalid HCL rejected, isolated unavailable Docker provider failed and recovered",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
async function main() {
  rejectedFixtures();
  for (const [i, client] of [user, other].entries()) {
    const data = {
      name: "IaC operator",
      email: i ? "other" + email : email,
      password: token,
    };
    await post("register", data, client).expect(201);
    await post("login", data, client).expect(200);
  }
  const projectId = (
    await post("projects", {
      name: "Disposable IaC",
      branch: "main",
      framework: "Node",
      repositoryUrl: demo,
    }).expect(201)
  ).body.id;
  const create = async (config: object) =>
    (await post("cloud", { projectId, config }).expect(201)).body.id as string;
  await request(app).get("/api/cloud").expect(401);
  await post("cloud", { projectId, config: defaults.local }, other).expect(404);
  for (const values of [
    { port: 22 },
    { inbound: "0.0.0.0/0" },
    { name: "../test" },
    { module: "x" },
    { subnet: "10.9.0.0/24" },
    { storage: 300 },
  ])
    await post("cloud", {
      projectId,
      config: { ...defaults.aws, ...values },
    }).expect(400);
  const aws = await create(defaults.aws);
  const id = await create(defaults.local);
  console.log("Test stacks", aws, id);
  const path = "cloud/" + id;
  let revision = 1;
  const get = async (stack = id) =>
    (await user.get("/api/cloud/" + stack).expect(200)).body;
  const wait = async (runId: string, stack = id, failed = false) => {
    for (let i = 0; i < 210; i++) {
      const s = await get(stack);
      const r = s.runs.find((r: { id: string }) => r.id === runId);
      if (r?.endedAt) {
        console.log(
          r.operation,
          r.status,
          r.summary.map(
            (e: { address: string; action: string }) =>
              e.address + " " + e.action,
          ),
          r.drift,
        );
        assert.equal(
          r.status,
          failed ? "FAILED" : "SUCCEEDED",
          r.logs.join("\n"),
        );
        return r;
      }
      await sleep(500);
    }
    throw Error("Worker timed out");
  };
  const start = async (operation: string, stack = id, extra: object = {}) =>
    (
      await post("cloud/" + stack + "/runs", {
        operation,
        revision,
        ...extra,
      }).expect(202)
    ).body.id;
  const run = async (op: string) => wait(await start(op));
  const review = async (planId: string) =>
    post(path + "/review", { planId }).expect(204);
  const apply = async (planId: string, op = "apply", failed = false) => {
    await review(planId);
    return wait(await start(op, id, { planId, confirm: true }), id, failed);
  };
  const edit = async (memory: number) => {
    await user
      .put("/api/" + path)
      .set("Origin", origin)
      .send({ revision, config: { ...defaults.local, memory } })
      .expect(204);
    revision++;
  };
  await other.get("/api/" + path).expect(404);
  await other.get("/api/" + path + "/files").expect(404);
  for (const operation of ["plan", "apply", "destroy"])
    await post(
      path + "/runs",
      {
        operation,
        revision,
        ...(operation === "plan"
          ? {}
          : { confirm: true, planId: randomUUID() }),
      },
      other,
    ).expect(404);
  const awsConfig = await get(aws);
  for (const n of graph(defaults.aws))
    assert(
      awsConfig.files["main.tf"].includes(
        'resource "' + n.address.replace(".", '" "') + '"',
      ),
    );
  await wait(await start("validate", aws), aws);
  await post("cloud/" + aws + "/runs", { operation: "plan", revision }).expect(
    403,
  );
  const initial = await start("validate");
  await post(path + "/runs", { operation: "plan", revision }).expect(409);
  await wait(initial);
  const plan = await run("plan");
  assert.equal(plan.summary.length, 3);
  await post(path + "/runs", {
    operation: "apply",
    planId: plan.id,
    revision,
    confirm: true,
  }).expect(409);
  await review(plan.id);
  await edit(112);
  await post(path + "/runs", {
    operation: "apply",
    planId: plan.id,
    revision,
    confirm: true,
  }).expect(409);
  const dir = join(root, "stacks", id);
  const altered = await run("plan");
  appendFileSync(join(dir, "review.tfplan"), "tampered");
  await apply(altered.id, "apply", true);
  await apply((await run("plan")).id);
  const verify = async (memory: number) => {
    const stack = await get();
    assert.equal(stack.status, "PROVISIONED");
    assert.equal(stack.recorded.length, 3);
    const found = await inspectLocal(id);
    assert.equal(found.containers.length, 1);
    assert.equal(found.networks.length, 1);
    assert.equal(found.images.length, 1);
    assert.equal(stack.outputs.container_id, found.containers[0].Id);
    assert.equal(stack.outputs.image_id, found.images[0].Id);
    assert.equal(stack.outputs.network_id, found.networks[0].Id);
    const value = await docker(
      "inspect",
      "-f",
      "{{.HostConfig.Memory}}",
      found.containers[0].Id,
    );
    assert.equal(Number(value), memory * 1048576);
    assert.equal(
      await docker(
        "inspect",
        "-f",
        "{{.HostConfig.CpuQuota}}/{{.HostConfig.CpuPeriod}}",
        found.containers[0].Id,
      ),
      "25000/100000",
    );
    assert.match(stack.outputs.application_url, /^http:\/\/127\.0\.0\.1:\d+$/);
    await sleep(1200);
    assert.equal(
      await (await fetch(stack.outputs.application_url)).text(),
      "DeployForge IaC " + id,
    );
    console.log("Verified", memory, "MiB", stack.outputs);
    return found.containers[0].Id;
  };
  const original = await verify(112);
  assert.equal(statSync(join(dir, "terraform.tfstate")).mode & 0o077, 0);
  const clean = await run("plan");
  assert.equal(clean.summary.length, 0);
  assert.deepEqual(clean.drift, []);
  await edit(144);
  const updated = await run("plan");
  assert.equal(updated.summary.length, 1);
  assert.equal(updated.summary[0].address, "docker_container.demo");
  assert.equal(updated.summary[0].action, "update");
  assert.deepEqual(updated.drift, []);
  await apply(updated.id);
  const cid = await verify(144);
  assert.equal(cid, original);
  await docker("rm", "-f", cid);
  const drift = await run("refresh");
  assert(
    drift.drift.some(
      (x: { address: string }) => x.address === "docker_container.demo",
    ),
  );
  const repair = await run("plan");
  assert.equal(repair.summary.length, 1);
  assert.equal(repair.summary[0].address, "docker_container.demo");
  assert.equal(repair.summary[0].action, "create");
  await apply(repair.id);
  assert.notEqual(await verify(144), cid);
  const teardown = await run("destroy-plan");
  assert.equal(teardown.summary.length, 3);
  await apply(teardown.id, "destroy");
  assert.deepEqual(await inspectLocal(id), {
    containers: [],
    images: [],
    networks: [],
  });
  assert.equal((await get()).status, "DESTROYED");
  writeFileSync(
    ".local/lifecycle7.json",
    JSON.stringify((await get()).runs, null, 2),
  );
  for (const stack of [id, aws])
    await user
      .delete("/api/cloud/" + stack)
      .set("Origin", origin)
      .expect(204);
  await db.user.deleteMany({
    where: { email: { in: [email, "other" + email] } },
  });
  console.log(
    "PASS isolation, stale plan, tampering, real lifecycle, drift, cleanup",
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
