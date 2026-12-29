import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { prepareLab } from "../apps/api/src/lab-provision";
import { db, sleep } from "../apps/api/src/runtime";
import type { LabReport } from "@deployforge/shared";
test("local lab, containment, recovery, incident and exported evidence", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.TEST_LAB !== "1",
    "Requires disposable operator provisioned releases",
  );
  test.setTimeout(180000);
  const headers = { Origin: "http://127.0.0.1:3100" },
    password = randomUUID(),
    email = randomUUID().slice(0, 8) + "@example.invalid";
  const data = { name: "Lab operator", email, password };
  let projectId = "";
  const post = (path: string) =>
    request.post("/api/" + path, { headers, data: {} });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  try {
    expect(
      (await request.post("/api/register", { headers, data })).status(),
    ).toBe(201);
    expect((await request.post("/api/login", { headers, data })).status()).toBe(
      200,
    );
    const p = await prepareLab(email);
    projectId = p.id;
    await page.setViewportSize({ width: 1500, height: 1000 });
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await button("Log in").click();
    await page.getByRole("link", { name: "Resilience Lab" }).click();
    await page.getByLabel("Disposable application").selectOption(p.id);
    await button("Container termination").click();
    await page.screenshot({
      path: "screenshots/resilience-lab.png",
      fullPage: true,
    });
    page.once("dialog", (dialog) => dialog.dismiss());
    await button("Start experiment").click();
    expect((await (await request.get("/api/lab")).json()).runs).toHaveLength(0);
    page.once("dialog", (dialog) => dialog.accept());
    await button("Start experiment").click();
    await expect(
      page.getByText("BASELINE", { exact: true }).first(),
    ).toBeVisible({ timeout: 12000 });
    await expect(page.getByText("Injection", { exact: true })).toBeVisible({
      timeout: 18000,
    });
    await expect(page.getByText("Verified", { exact: true })).toBeVisible({
      timeout: 50000,
    });
    await expect(
      page.getByText("COMPLETED", { exact: true }).first(),
    ).toBeVisible({ timeout: 30000 });
    await page.screenshot({
      path: "screenshots/resilience-results.png",
      fullPage: true,
    });
    await page.getByRole("link", { name: "Review incident" }).click();
    await button("Acknowledge").click();
    await button("Resolve incident").click();
    await expect(
      page.getByText("RESOLVED", { exact: true }).first(),
    ).toBeVisible();
    await page.screenshot({
      path: "screenshots/resilience-incident.png",
      fullPage: true,
    });
    await page.getByRole("link", { name: "Experiment report" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export JSON" }).click();
    const report = JSON.parse(
      readFileSync(await (await download).path(), "utf8"),
    ) as LabReport;
    expect(report.incident?.status).toBe("RESOLVED");
    expect(report.stats.All.failed).toBeGreaterThan(0);
    expect(report.stats.After.availability).toBe(100);
    expect(report.samples.length).toBe(report.stats.All.total);
    expect(JSON.stringify(report)).not.toContain("encrypted");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("Phase comparison")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    console.log(
      "Recovered and exported",
      report.id,
      report.stats.All,
      report.detectionMs,
      report.recoveryMs,
      report.downtimeMs,
    );
  } finally {
    await page.close();
    if (projectId) {
      await db.experiment.updateMany({
        where: { projectId, slot: 1 },
        data: { cancelled: true },
      });
      const idle = async () => {
        for (let n = 0; n < 120; n++) {
          if (
            !(await db.experiment.count({ where: { projectId, slot: 1 } })) &&
            !(await db.deployment.count({
              where: { projectId, action: { not: null } },
            }))
          )
            return;
          await sleep(500);
        }
        throw Error("Cleanup timeout");
      };
      await idle();
      for (const d of await db.deployment.findMany({ where: { projectId } })) {
        for (const cmd of d.role === "ACTIVE"
          ? ["stop", "remove"]
          : d.container || d.image
            ? ["remove"]
            : []) {
          expect(
            (
              await post(
                "projects/" + projectId + "/deployments/" + d.id + "/" + cmd,
              )
            ).ok(),
          ).toBeTruthy();
          await idle();
        }
      }
      await db.user.delete({ where: { email } });
    }
    await db.$disconnect();
  }
});
