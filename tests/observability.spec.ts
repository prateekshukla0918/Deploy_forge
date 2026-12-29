import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { demo, fixture } from "../apps/api/src/engine";
import { resolve } from "node:path";
const compose = (action: string) =>
  execFileSync(
    "docker-compose",
    [
      "--context",
      "colima-deployforge",
      "-p",
      "deployforge",
      "--profile",
      "monitoring",
      action,
      "prometheus",
    ],
    { timeout: 30000 },
  );
test("measure two versions, alerts, privacy, degraded monitoring and rollback", async ({
  page,
  request,
  playwright,
}) => {
  test.skip(
    process.env.TEST_MONITORING !== "1",
    "Requires optional monitoring and permission to stop its disposable Prometheus",
  );
  test.setTimeout(300000);
  const headers = { Origin: "http://127.0.0.1:3100" },
    password = randomUUID(),
    email = randomUUID().slice(0, 8) + "@example.invalid";
  const db = new PrismaClient();
  const other = await playwright.request.newContext({
    baseURL: headers.Origin,
  });
  for (const [i, client] of [request, other].entries()) {
    const data = {
      name: "Monitoring test",
      email: i ? "other" + email : email,
      password,
    };
    for (const path of ["register", "login"])
      expect(
        (await client.post("/api/" + path, { headers, data })).ok(),
      ).toBeTruthy();
  }
  const project = await (
    await request.post("/api/projects", {
      headers,
      data: {
        name: "Metrics demo",
        repositoryUrl: demo,
        branch: "main",
        framework: "Node",
      },
    })
  ).json();
  const path = "/api/projects/" + project.id,
    deploy = path + "/deployments",
    base = path + "/monitoring";
  const monitor = async () => await (await request.get(base)).json();
  const stats = async (id: string) =>
    await (await request.get(base + "/metrics?range=300&release=" + id)).json();
  const launch = async (version: number) => {
    const sha = readFileSync(
      resolve(fixture, "..", "version-" + version + ".sha"),
      "utf8",
    ).trim();
    const res = await request.post(deploy, {
      headers,
      data: {
        branch: "main",
        sha,
        env: { FORGE_TEST_LOAD: "enabled" },
        config: {
          interval: 1,
          successes: 2,
          failures: 2,
          stabilize: 6,
          startup: 6,
        },
      },
    });
    expect(res.status()).toBe(202);
    const { id } = await res.json();
    await expect
      .poll(
        async () =>
          (await db.deployment.findUniqueOrThrow({ where: { id } })).phase,
        { timeout: 40000 },
      )
      .toBe(version === 4 ? "ROLLED_BACK" : "STABLE");
    return await db.deployment.findUniqueOrThrow({ where: { id } });
  };
  const first = await launch(1),
    url = first.url!;
  console.log("Temporary project", project.id);
  for (const suffix of ["", "/logs", "/metrics?range=300&release=" + first.id])
    expect((await other.get(base + suffix)).status()).toBe(404);
  expect(
    (await other.put(base + "/rule", { headers, data: {} })).status(),
  ).toBe(404);
  expect(
    (
      await request.get(base + "/metrics?release=" + first.id + "&query=up")
    ).status(),
  ).toBe(400);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Log in").click();
  await page.getByText("Metrics demo").click();
  await page
    .getByRole("main")
    .getByRole("link", { name: "Observability" })
    .click();
  await page.getByLabel("Time range").selectOption("300");
  await expect(page.getByRole("img", { name: "Memory over time" })).toBeVisible(
    { timeout: 25000 },
  );
  await page.setViewportSize({ width: 390, height: 840 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  await button("Logs").click();
  await page.getByLabel("Source", { exact: true }).selectOption("app");
  await page.getByLabel("Search logs").fill("Demo listening");
  await expect(page.getByText(/Demo listening/)).toBeVisible({
    timeout: 10000,
  });
  await button("Alerts").click();
  await page.getByLabel("Signal").selectOption("errors");
  await page.getByLabel("Threshold").fill("10");
  await page.getByLabel("Evaluation duration (s)").fill("2");
  await button("Save rule").click();
  await expect(page.getByText("Rule saved")).toBeVisible();
  async function traffic(id: string) {
    await expect
      .poll(async () => (await stats(id)).summary?.samples ?? 0, {
        timeout: 25000,
      })
      .toBeGreaterThanOrEqual(2);
    for (let i = 0; i < 20; i++)
      expect(
        (
          await request.get(url + (i < 16 ? "/sample" : "/sample-error"))
        ).status(),
      ).toBe(i < 16 ? 200 : 503);
    await expect
      .poll(async () => (await stats(id)).summary?.requests, { timeout: 20000 })
      .toBe(20);
    const m = (await stats(id)).summary;
    console.log("Measurements", JSON.stringify(m));
    expect(m.upstream).toBe(4);
    expect(m.errors).toBe(20);
    expect(m.latency).toBeGreaterThanOrEqual(35);
    return m;
  }
  await traffic(first.id);
  await expect(button("Acknowledge")).toHaveCount(1, { timeout: 15000 });
  await expect(page.getByText(/open · errors/)).toBeVisible({ timeout: 10000 });
  const alert = (await monitor()).alerts[0];
  expect(
    (
      await other.post(base + "/alerts/" + alert.id + "/ack", { headers })
    ).status(),
  ).toBe(404);
  await button("Acknowledge").click();
  await expect(page.getByText("Acknowledged", { exact: true })).toBeVisible();
  await page.screenshot({
    path: "screenshots/phase8/alerts.png",
    fullPage: true,
  });
  for (let i = 0; i < 24; i++) await request.get(url + "/");
  await expect(page.getByText(/Resolved ·/)).toBeVisible({ timeout: 15000 });
  const history = (await monitor()).alerts.filter(
    (a: { metric: string }) => a.metric === "errors",
  );
  expect(history.length).toBe(1);
  expect(history[0].acknowledgedAt).toBeTruthy();
  expect(history[0].resolvedAt).toBeTruthy();
  console.log(
    "One notification, acknowledged and resolved",
    history[0].createdAt,
    history[0].resolvedAt,
  );
  await button("Overview").click();
  try {
    compose("stop");
    await expect(page.getByText(/Monitoring unavailable/)).toBeVisible({
      timeout: 17000,
    });
    const two = await launch(2);
    expect(await (await request.get(url + "/")).text()).toContain("Version 2");
    console.log("Prometheus offline, V2 promoted", two.id);
  } finally {
    compose("start");
  }
  const second = await db.deployment.findFirstOrThrow({
    where: { projectId: project.id, role: "ACTIVE" },
  });
  await traffic(second.id);
  await button("Compare").click();
  await expect(page.getByText("P95 bucket (ms)")).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByText(/CPU samples/)).toHaveCount(2);
  await page.screenshot({
    path: "screenshots/phase8/compare.png",
    fullPage: true,
  });
  const before = (await stats(second.id)).current.memory;
  expect((await request.get(url + "/work")).status()).toBe(200);
  await expect
    .poll(async () => (await stats(second.id)).current.memory, {
      timeout: 15000,
    })
    .toBeGreaterThan(before + 15000000);
  console.log("Memory bytes", before, (await stats(second.id)).current.memory);
  const secret = randomUUID();
  await request.get(url + "/missing?token=" + secret);
  await expect
    .poll(
      async () =>
        await (
          await request.get(base + "/logs?source=nginx&search=404&download=1")
        ).text(),
      { timeout: 10000 },
    )
    .toContain("HTTP 404");
  expect(
    await (await request.get(base + "/logs?download=1")).text(),
  ).not.toContain(secret);
  const four = await launch(4);
  await expect
    .poll(
      async () =>
        (await monitor()).alerts.some(
          (a: { metric: string }) => a.metric === "rollback",
        ),
      { timeout: 20000 },
    )
    .toBeTruthy();
  console.log("Rollback alert", four.detectionMs, four.recoveryMs);
  expect(await (await request.get(url)).text()).toContain("Version 2");
  await page.close();
  await expect
    .poll(
      async () =>
        db.deployment.count({
          where: { projectId: project.id, action: { not: null } },
        }),
      { timeout: 20000 },
    )
    .toBe(0);
  for (const [d, actions] of [
    [second, ["stop", "remove"]],
    [first, ["remove"]],
  ] as const)
    for (const action of actions) {
      expect(
        (
          await request.post(deploy + "/" + d.id + "/" + action, { headers })
        ).ok(),
      ).toBeTruthy();
      await expect
        .poll(
          async () =>
            (await db.deployment.findUniqueOrThrow({ where: { id: d.id } }))
              .action,
          { timeout: 18000 },
        )
        .toBeNull();
    }
  await db.user.deleteMany({
    where: { email: { in: [email, "other" + email] } },
  });
  await db.$disconnect();
  await other.dispose();
});
