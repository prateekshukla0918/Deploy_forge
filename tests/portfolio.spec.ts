import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { prepareLab } from "../apps/api/src/lab-provision";
import { db, sleep, docker } from "../apps/api/src/runtime";
import { demo } from "../apps/api/src/engine";
import { version } from "../apps/api/src/lab-fixture";
import { inspectLocal } from "../apps/api/src/iac/plan";
import type { LabReport, StackDetail } from "@deployforge/shared";

test("one operator journey with bounded gateway and API sampling", async ({
  page,
}) => {
  test.skip(
    process.env.TEST_PORTFOLIO !== "1",
    "Requires both local workers and monitoring",
  );
  test.setTimeout(420000);
  const base = "http://127.0.0.1:3100";
  const headers = { Origin: base };
  const email = "demo-" + randomUUID().slice(0, 8) + "@example.invalid",
    password = randomUUID();
  const samples: Record<string, number[]> = {};
  const point = async <T>(key: string, call: () => Promise<T>) => {
    const t = performance.now();
    const result = await call();
    (samples[key] ??= []).push(+(performance.now() - t).toFixed(2));
    return result;
  };
  const api = async (
    path: string,
    method = "GET",
    data?: object,
    expected = 200,
  ) => {
    const r = await page.request.fetch("/api/" + path, {
      method,
      headers,
      data,
      timeout: 12000,
    });
    expect(r.status(), path).toBe(expected);
    if (expected !== 204) return r.json();
  };
  const post = (path: string, data: object, expected = 202) =>
    api(path, "POST", data, expected);
  const poll = <T>(fn: () => Promise<T>) =>
    expect.poll(fn, { timeout: 65000, intervals: [500, 850, 1000] });
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const capture = async (name: string) => {
    await page.screenshot({
      path: "screenshots/phase8/" + name + ".png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
        message: name,
      })
      .toBeLessThanOrEqual(390);
    await page.screenshot({
      path: ".local/phase8/ui/" + name + "-390.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 1500, height: 1000 });
  };
  let pid = "",
    sid = "",
    signedIn = false;
  const stack = async (): Promise<StackDetail> => api("cloud/" + sid);
  const idleStack = async () => {
    await poll(async () => (await stack()).busy).toBe(false);
    return stack();
  };
  const planAndApply = async (destroy = false) => {
    const s = await idleStack(),
      url = "cloud/" + sid;
    const revision = s.revision;
    await post(url + "/runs", {
      revision,
      operation: destroy ? "destroy-plan" : "plan",
    });
    const plan = await idleStack();
    expect(plan.status).toBe("PLAN_READY");
    const planId = plan.readyPlan;
    await post(url + "/review", { planId }, 204);
    await post(url + "/runs", {
      revision,
      operation: destroy ? "destroy" : "apply",
      planId,
      confirm: true,
    });
    const result = await idleStack();
    expect(result.status).toBe(destroy ? "DESTROYED" : "PROVISIONED");
    return { result, changes: plan.runs[0].summary };
  };
  const cleanup = async () => {
    if (sid) {
      const s = await idleStack();
      if (
        s.status !== "DESTROYED" &&
        s.runs.some((r) => r.operation === "apply")
      )
        await planAndApply(true);
      expect(await inspectLocal(sid)).toEqual({
        containers: [],
        images: [],
        networks: [],
      });
      await api("cloud/" + sid, "DELETE", undefined, 204);
      sid = "";
    }
    const projects = await db.project.findMany({ where: { owner: { email } } });
    for (const { id: projectId } of projects) {
      await db.experiment.updateMany({
        where: { projectId, slot: 1 },
        data: { cancelled: true },
      });
      await poll(() =>
        db.experiment.count({ where: { projectId, slot: 1 } }),
      ).toBe(0);
      const idle = () =>
        poll(() =>
          db.deployment.count({ where: { projectId, action: { not: null } } }),
        ).toBe(0);
      await idle();
      for (const d of await db.deployment.findMany({ where: { projectId } })) {
        for (const action of d.role === "ACTIVE"
          ? ["stop", "remove"]
          : d.container || d.image
            ? ["remove"]
            : []) {
          await post(
            "projects/" + projectId + "/deployments/" + d.id + "/" + action,
            {},
            204,
          );
          await idle();
        }
      }
      await api("projects/" + projectId, "DELETE", undefined, 204);
    }
  };
  try {
    await page.setViewportSize({ width: 1500, height: 1000 });
    await page.goto("/");
    await page.getByRole("link", { name: "Create workspace" }).click();
    await field("Name").fill("Demo operator");
    await field("Email").fill(email);
    await field("Password").fill(password);
    await btn("Create account").click();
    await expect(page).toHaveURL(/\/login$/);
    await field("Email").fill(email);
    await field("Password").fill(password);
    await btn("Log in").click();
    await expect(page).toHaveURL(/\/dashboard$/);
    signedIn = true;
    const cookie = (await page.context().cookies()).find(
      (c) => c.name === "forge",
    )!;
    const project = await post(
      "projects",
      {
        name: "Beacon API",
        repositoryUrl: demo,
        branch: "main",
        framework: "Node",
      },
      201,
    );
    pid = project.id;
    console.log("Temporary journey project", pid);
    const path = "projects/" + pid,
      deploy = path + "/deployments";
    expect(
      (await db.project.findUniqueOrThrow({ where: { id: pid } }))
        .repositoryUrl,
    ).toBe(demo);
    for (let i = 0; i < 10; i++) {
      await point("dashboard", () => api("projects"));
      await point("project", () => api(path));
    }
    const launch = async (v: number) => {
      const payload = {
        branch: "main",
        sha: await version(v),
        config: { startup: 7, interval: 1, failures: 2, stabilize: 4 },
      };
      return point("enqueue", () => post(deploy, payload));
    };
    const done = async (id: string) => {
      await poll(async () => (await api(deploy + "/" + id)).action).toBeNull();
      return db.deployment.findUniqueOrThrow({ where: { id, projectId: pid } });
    };
    const initial = await launch(1);
    await page.goto("/" + deploy);
    await expect(page.getByText("Live", { exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(
      page.getByText("Demo listening on 8080", { exact: false }),
    ).toBeVisible({ timeout: 45000 });
    const one = await done(initial.id);
    expect(one.condition).toBe("HEALTHY");
    expect(
      await db.deploymentLog.count({
        where: { deploymentId: one.id, source: "build" },
      }),
    ).toBeGreaterThan(0);
    await field("Filter logs").selectOption("build");
    await expect(
      page.locator(".font-mono").filter({ hasText: /build/i }).first(),
    ).toBeVisible();
    await field("Search logs").fill("absent-marker-8888");
    await expect(page.getByText("No matching log lines.")).toBeVisible();
    await field("Search logs").fill("");
    await field("Filter logs").selectOption("");
    await field("Auto-scroll").uncheck();
    await field("Auto-scroll").check();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download", exact: true }).click();
    expect(readFileSync(await (await download).path(), "utf8")).toContain(
      "Demo listening",
    );
    await page.getByText("Deployment details", { exact: true }).click();
    await capture("release");
    const url = one.url!;
    const getApp = async () => {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
      expect(r.status).toBe(200);
      return {
        release: r.headers.get("x-deployforge-release"),
        text: await r.text(),
      };
    };
    expect(await (await fetch(url + "/health")).text()).toBe("OK");
    await page.goto("/infrastructure?project=" + pid);
    await expect(
      page.locator('.react-flow__node[data-id="' + one.id + '"]'),
    ).toBeVisible({ timeout: 18000 });
    const metrics = () =>
      api(path + "/monitoring/metrics?range=300&release=" + one.id);
    await poll(async () => (await metrics()).summary.samples).toBeGreaterThan(
      0,
    );
    for (let i = 0; i < 16; i++)
      expect((await point("gateway", getApp)).text).toContain("Version 1");
    await poll(async () => (await metrics()).summary.requests).toBeGreaterThan(
      0,
    );
    const { summary } = await metrics();
    expect(summary.cpu).not.toBeNull();
    expect(summary.memory).toBeGreaterThan(0);
    for (let i = 0; i < 8; i++) {
      const view = await point("infrastructure", () =>
        api(path + "/infrastructure"),
      );
      expect(view.snapshot.route).toBe(one.id);
      await point("metrics", metrics);
    }
    await page.goto("/observability?project=" + pid);
    await field("Time range").selectOption("300");
    await expect(
      page.getByRole("img", { name: "Memory over time" }),
    ).toBeVisible({ timeout: 15000 });
    await capture("monitoring");
    const probes = [await point("switch", getApp)];
    const t = Date.now();
    const replacement = await launch(2);
    let switchedAt = 0;
    for (let i = 0; i < 130; i++) {
      const sample = await point("switch", getApp);
      probes.push(sample);
      if (sample.release === replacement.id && !switchedAt)
        switchedAt = Date.now() - t;
      if (switchedAt && Date.now() - t > switchedAt + 2000) break;
      await sleep(160);
    }
    const two = await done(replacement.id);
    expect(two.phase).toBe("STABLE");
    expect(switchedAt).toBeGreaterThan(0);
    const first = probes.findIndex((p) => p.release === two.id);
    expect(first).toBeGreaterThan(0);
    probes.forEach((v, i) => {
      expect(v.release).toBe(i < first ? one.id : two.id);
      expect(v.text).toContain(i < first ? "Version 1" : "Version 2");
    });
    const rejected = await done((await launch(3)).id);
    expect(rejected.stage).toBe("FAILED");
    expect((await getApp()).release).toBe(two.id);
    await page.goto("/" + deploy);
    await expect(btn("Retry")).toBeVisible();
    await capture("rejected");
    console.log("Verified releases and monitoring", probes.length, switchedAt);
    const lab = await prepareLab(email);
    const experiment = await post("lab", {
      projectId: lab.id,
      kind: "terminate",
      seconds: 10,
      confirm: true,
    });
    await poll(async () => (await api("lab/" + experiment.id)).state).toBe(
      "COMPLETED",
    );
    const report: LabReport = await api("lab/" + experiment.id);
    expect(report.stats.After.availability).toBe(100);
    expect(report.detectionMs).not.toBeNull();
    expect(report.recoveryMs).not.toBeNull();
    const incident = await api("incidents/" + report.incident!.id);
    expect(incident.experimentId).toBe(experiment.id);
    await page.goto("/incidents?id=" + incident.id);
    await expect(
      page.getByRole("link", { name: "Experiment report" }),
    ).toBeVisible();
    await capture("incident");
    console.log("Verified lab", report.detectionMs, report.recoveryMs);
    const config = {
      provider: "local",
      name: "beacon-local",
      memory: 96,
      cpu: 0.25,
      port: 8080,
    };
    sid = (await post("cloud", { projectId: pid, config }, 201)).id;
    const stackId = sid;
    expect((await stack()).files["main.tf"]).toContain(
      "docker_network.private",
    );
    const created = await planAndApply();
    expect(created.changes).toHaveLength(3);
    const cid = created.result.outputs.container_id;
    expect(
      await (await fetch(created.result.outputs.application_url)).text(),
    ).toContain(sid);
    const memory = async () =>
      Number(await docker("inspect", "-f", "{{.HostConfig.Memory}}", cid)) /
      1048576;
    expect(await memory()).toBe(96);
    await page.goto("/cloud?stack=" + sid);
    await field("Memory (MiB)").fill("128");
    await btn("Save revision").click();
    await poll(async () => (await stack()).revision).toBe(2);
    const modified = await planAndApply();
    expect(modified.changes).toMatchObject([
      { action: "update", address: "docker_container.demo" },
    ]);
    expect(modified.result.outputs.container_id).toBe(cid);
    expect(await memory()).toBe(128);
    const removed = await planAndApply(true);
    expect(removed.changes).toHaveLength(3);
    expect(removed.result.recorded).toHaveLength(0);
    expect(
      await db.stackRun.count({ where: { stackId, status: "SUCCEEDED" } }),
    ).toBe(6);
    await cleanup();
    await page.goto("/dashboard");
    await expect(page.getByText("No projects yet")).toBeVisible();
    await btn("Log out").click();
    await expect(page).toHaveURL(/\/login$/);
    signedIn = false;
    expect(
      (
        await fetch(base + "/api/me", {
          headers: { cookie: "forge=" + cookie.value },
        })
      ).status,
    ).toBe(401);
    const results = Object.fromEntries(
      Object.entries(samples).map(([k, a]) => {
        const ordered = [...a].sort((x, y) => x - y);
        return [
          k,
          {
            count: a.length,
            meanMs: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2),
            p95Ms: ordered[Math.ceil(a.length * 0.95) - 1],
            unexpectedFailures: 0,
            samplesMs: a,
          },
        ];
      }),
    );
    const { detectionMs, recoveryMs, downtimeMs, stats } = report;
    const evidence = {
      completedAt: new Date(),
      projectId: pid,
      requests: results,
      summary,
      switch: {
        from: one.id,
        to: two.id,
        firstNewMs: switchedAt,
        oldCount: first,
        newCount: probes.length - first,
        observedFailedProbes: probes.filter((p) => !p.release).length,
      },
      rejected: rejected.id,
      experiment: { id: report.id, detectionMs, recoveryMs, downtimeMs, stats },
      terraform: {
        stackId,
        changes: modified.changes,
        final: removed.result.status,
      },
      revokedHttpStatus: 401,
    };
    mkdirSync("reports/phase8", { recursive: true });
    writeFileSync(
      "reports/phase8/journey.json",
      JSON.stringify(evidence, null, 2) + "\n",
    );
    console.log("Journey complete", stackId);
  } finally {
    if (signedIn) await cleanup();
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  }
});
