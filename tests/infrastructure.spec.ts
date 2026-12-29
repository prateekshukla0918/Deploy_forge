import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { demo } from "../apps/api/src/engine";
import { db, owned, docker } from "../apps/api/src/runtime";
import type { InventoryView } from "@deployforge/shared";
test("worker inventory, flow, release controls and isolation", async ({
  page,
  request,
  playwright,
}) => {
  test.setTimeout(300000);
  const worker =
    process.env.TEST_OWN_WORKER === "1"
      ? spawn(process.execPath, ["apps/api/dist/worker.js"], {
          stdio: "inherit",
        })
      : null;
  const headers = { Origin: "http://127.0.0.1:3100" },
    password = randomUUID(),
    email = randomUUID().slice(0, 8) + "@example.invalid";
  const other = await playwright.request.newContext({
    baseURL: headers.Origin,
  });
  const post = (url: string, data: object = {}) =>
    request.post(url, { headers, data });
  const poll = <T>(fn: () => Promise<T>) =>
    expect.poll(fn, { timeout: 45000, intervals: [500, 800, 1200] });
  let pid = "";
  try {
    for (const [i, client] of [request, other].entries()) {
      const data = {
        name: "Infra operator",
        email: i ? "other" + email : email,
        password,
      };
      for (const path of ["register", "login"])
        expect(
          (await client.post("/api/" + path, { headers, data })).ok(),
        ).toBeTruthy();
    }
    const project = await (
      await post("/api/projects", {
        name: "Atlas API",
        branch: "main",
        framework: "Node",
        repositoryUrl: demo,
      })
    ).json();
    pid = project.id;
    console.log("Temporary project", pid);
    const base = "/api/projects/" + pid,
      inventory = base + "/infrastructure",
      path = base + "/deployments";
    const state = async () =>
      (await (await request.get(inventory)).json()) as InventoryView;
    const snapshot = async () => (await state()).snapshot;
    const release = async (id: string) =>
      (await snapshot())?.releases.find((r) => r.id === id);
    const build = async (v: number) => {
      const sha = readFileSync(".local/version-" + v + ".sha", "utf8").trim();
      const r = await post(path, {
        branch: "main",
        sha,
        env: { TEST_SECRET: password },
        config: {
          interval: 1,
          successes: 2,
          failures: 2,
          stabilize: 5,
          startup: 7,
          grace: 2,
        },
      });
      expect(r.status()).toBe(202);
      return (await r.json()).id as string;
    };
    expect((await other.get(inventory)).status()).toEqual(404);
    expect(await (await other.get("/api/infrastructure")).json()).toEqual([]);
    expect(
      (
        await other.put(inventory + "/dependencies", {
          headers,
          data: { dependencies: ["Redis"] },
        })
      ).status(),
    ).toBe(404);
    const one = await build(1);
    await poll(async () => (await release(one))?.phase).toBe("STABLE");
    const c = (await release(one))!.runtime!;
    expect(c.id).toBe(await owned(one));
    expect(c.image).toBe((await release(one))?.image?.id);
    expect(c.networks).toContain("deployforge-edge");
    expect(c.ports[0]).toContain(await docker("port", c.id, "8080/tcp"));
    expect((await snapshot())?.route).toBe(one);
    expect(JSON.stringify(await state())).not.toContain(password);
    for (const cmd of ["stop", "reboot", "resize"])
      expect(
        (await other.post(path + "/" + one + "/" + cmd, { headers })).status(),
      ).toBe(404);
    expect((await post(path + "/" + c.id + "/stop")).status()).toBe(400);
    expect((await post(path + "/" + randomUUID() + "/stop")).status()).toBe(
      404,
    );
    expect((await post(path + "/" + one + "/exec")).status()).toBe(409);
    expect(
      (
        await post(path + "/" + one + "/resize", { cpu: 2, memory: 2048 })
      ).status(),
    ).toBe(400);
    expect(
      (await post(path + "/" + one + "/resize", { memory: 64 })).status(),
    ).toBe(400);
    expect(
      (
        await post(path + "/" + one + "/resize", {
          cpu: 0.3,
          memory: 512,
          command: "invalid",
        })
      ).status(),
    ).toBe(400);
    await page.setViewportSize({ width: 1560, height: 1040 });
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    const btn = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await btn("Log in").click();
    await page.getByText("Atlas API").click();
    await page
      .getByRole("main")
      .getByRole("link", { name: "Infrastructure" })
      .click();
    const node = (id: string) =>
      page.locator('.react-flow__node[data-id="' + id + '"]');
    await expect(node(one)).toBeVisible({ timeout: 15000 });
    await expect(page.locator(".react-flow__edge.animated")).toHaveCount(1);
    await btn("Dependencies").click();
    await page.getByLabel("PostgreSQL", { exact: true }).check();
    await btn("Save dependencies").click();
    await expect(node("dep0")).toBeVisible();
    await poll(async () =>
      Boolean((await state()).metrics[one]?.memory),
    ).toBeTruthy();
    await node(one).click();
    const details = page.getByRole("dialog");
    await expect(details).toContainText(c.id);
    await expect(details).toContainText(/MiB/);
    await expect(details).toContainText(/\d+(\.\d+)?%/, { timeout: 16000 });
    await page.screenshot({ path: "screenshots/infra-details.png" });
    page.on("dialog", (dialog) => dialog.accept());
    await btn("Restart").click();
    await poll(async () => {
      const r = await release(one);
      return (
        r?.phase === "STABLE" &&
        r.runtime?.started !== c.started &&
        r.runtime?.status === "running"
      );
    }).toBe(true);
    expect((await snapshot())?.route).toBe(one);
    await btn("Application logs").click();
    await expect(details).toContainText("Demo listening", { timeout: 10000 });
    await btn("Hide logs").click();
    await details.getByText("CPU & memory limits").click();
    await details.getByLabel("CPU cores").fill("0.7");
    await details.getByLabel("Memory (MiB)").fill("160");
    await btn("Deploy new limits").click();
    await btn("Close details").click();
    await poll(async () =>
      (await snapshot())?.releases.some((r) => r.role === "CANDIDATE"),
    ).toBeTruthy();
    const two = (await snapshot())!.releases.find(
      (r) => r.role === "CANDIDATE",
    )!.id;
    await expect(node(two)).toBeVisible({ timeout: 10000 });
    await poll(async () => (await release(two))?.phase).toBe("STABLE");
    await poll(async () => (await release(one))?.runtime?.status).toBe(
      "exited",
    );
    expect((await snapshot())?.route).toBe(two);
    expect((await release(two))?.runtime).toMatchObject({
      memory: 160,
      cpu: 0.7,
    });
    await expect(node(one)).toContainText("Standby", { timeout: 10000 });
    await page.mouse.move(50, 50);
    await expect(node(two)).toContainText("Active release");
    await expect(
      page.locator(".react-flow__minimap-node").first(),
    ).toBeVisible();
    await expect(page.locator(".react-flow__edge.animated")).toHaveCount(1);
    await page.waitForTimeout(500);
    await page.screenshot({
      path: "screenshots/infra-graph.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".react-flow").scrollIntoViewIfNeeded();
    await expect(node(two)).toBeInViewport({ ratio: 0.95 });
    await expect(node("graf")).toBeInViewport({ ratio: 0.95 });
    await page.waitForTimeout(400);
    await page.screenshot({
      path: "screenshots/infra-mobile-graph.png",
      fullPage: true,
    });
    await node(two).click();
    await expect(details).toBeVisible();
    await btn("Close details").click();
    await btn("List").click();
    await expect(
      page.getByText("Active release ·", { exact: false }),
    ).toBeVisible();
    await page.screenshot({
      path: "screenshots/infra-mobile.png",
      fullPage: true,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.getByText("Active release ·", { exact: false }).click();
    await details.getByRole("link", { name: /Deployment details/ }).click();
    await expect(page).toHaveURL(new RegExp("release=" + two));
    await page.goBack();
    await expect(node(two)).toBeVisible({ timeout: 10000 });
    if (worker) {
      worker.kill("SIGSTOP");
      try {
        await expect(page.getByText(/Stale inventory/)).toBeVisible({
          timeout: 18000,
        });
      } finally {
        worker.kill("SIGCONT");
      }
      await expect(page.getByText(/Stale inventory/)).toHaveCount(0, {
        timeout: 12000,
      });
      console.log("Stale snapshot and recovery verified");
    }
    const four = await build(4);
    await poll(async () => (await snapshot())?.route).toBe(four);
    await poll(async () => (await snapshot())?.route).toBe(two);
    await poll(async () => (await release(two))?.phase).toBe("STABLE");
    await expect(
      page.locator('.react-flow__edge.animated[data-id="gateway' + two + '"]'),
    ).toBeVisible({ timeout: 10000 });
    expect((await post(path + "/" + one + "/rollback")).ok()).toBeTruthy();
    await poll(async () => (await snapshot())?.route).toBe(one);
    await poll(async () => (await release(one))?.phase).toBe("STABLE");
    await expect(
      page.locator('.react-flow__edge.animated[data-id="gateway' + one + '"]'),
    ).toBeVisible({ timeout: 10000 });
    await node(one).click();
    for (const [cmd, phase] of [
      ["Stop", "STOPPED"],
      ["Start", "STABLE"],
      ["Stop", "STOPPED"],
    ]) {
      await btn(cmd).click({ timeout: 12000 });
      await poll(async () => (await release(one))?.phase).toBe(phase);
      expect((await release(one))?.runtime?.status).toBe(
        phase === "STABLE" ? "running" : "exited",
      );
    }
    for (const id of [one, two]) {
      expect((await post(path + "/" + id + "/remove")).ok()).toBeTruthy();
      await poll(async () => !!(await release(id))).toBe(false);
    }
    expect((await snapshot())?.releases.length).toBe(0);
    console.log(
      "Docker match, restart, resize, promotion, automatic and manual rollback, stop/start and cleanup passed",
    );
  } finally {
    await page.close();
    if (pid) {
      for (
        let i = 0;
        i < 30 &&
        (await db.deployment.count({
          where: { projectId: pid, action: { not: null } },
        }));
        i++
      )
        await new Promise((r) => setTimeout(r, 1000));
      const rows = await db.deployment.findMany({ where: { projectId: pid } });
      for (const r of rows) {
        for (const action of r.role === "ACTIVE"
          ? ["stop", "remove"]
          : r.container || r.image
            ? ["remove"]
            : []) {
          await post(
            "/api/projects/" + pid + "/deployments/" + r.id + "/" + action,
          );
          await poll(
            async () =>
              (await db.deployment.findUniqueOrThrow({ where: { id: r.id } }))
                .action,
          ).toBeNull();
        }
      }
      if (
        !(await db.deployment.count({
          where: {
            projectId: pid,
            OR: [{ container: { not: null } }, { image: { not: null } }],
          },
        }))
      )
        await db.user.deleteMany({
          where: { email: { in: [email, "other" + email] } },
        });
    }
    worker?.kill("SIGTERM");
    await other.dispose();
    await db.$disconnect();
  }
});
