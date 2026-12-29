import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { demo } from "../apps/api/src/engine";
test("inspect candidate, gateway promotion, failed version and recovery timeline", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  const headers = { Origin: "http://127.0.0.1:3100" },
    email = randomUUID() + "@example.invalid",
    password = randomUUID();
  const data = { email, password, name: "Release browser" };
  const post = (url: string, data: object) =>
    request.post("/api/" + url, { headers, data });
  await post("register", data);
  await post("login", data);
  const project = await (
    await post("projects", {
      name: "Blue green",
      branch: "main",
      repositoryUrl: demo,
      framework: "Node",
    })
  ).json();
  const path = "projects/" + project.id + "/deployments";
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByText("Blue green").click();
  await page.getByRole("link", { name: "Deployments" }).click();
  async function deploy(version: number) {
    await page.getByText("New deployment").click();
    await page
      .getByLabel("Commit SHA")
      .fill(readFileSync(".local/version-" + version + ".sha", "utf8").trim());
    await page.getByLabel("Check interval (s)").fill("1");
    await page.getByLabel("Failure threshold").fill("2");
    await page.getByLabel("Stabilization (s)").fill("6");
    await page.getByLabel("Readiness successes").fill("3");
    await page.getByRole("button", { name: "Deploy", exact: true }).click();
    await expect(page.getByRole("button", { name: /Candidate/ })).toContainText(
      "STARTING",
      { timeout: 15000 },
    );
  }
  await deploy(1);
  const active = page.getByRole("button", { name: /^Active/ });
  await expect(active).toContainText("STABLE", { timeout: 30000 });
  const url = await page
    .getByRole("link", { name: "Open application" })
    .getAttribute("href");
  expect(await (await request.get(url!)).text()).toContain("Version 1");
  await deploy(4);
  await expect(active).toContainText("STABILIZING", { timeout: 20000 });
  expect(await (await request.get(url!)).text()).toContain("Version 4");
  await expect(
    page.getByText("Automatic rollback", { exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect(active).toContainText("STABLE", { timeout: 20000 });
  expect(await (await request.get(url!)).text()).toContain("Version 1");
  await page.reload();
  await expect(page.getByText("Deployment history")).toBeVisible();
  await expect(page.getByText(/Rollback RECOVERED/)).toBeVisible();
  await page.close();
  const db = new PrismaClient();
  const d = await db.deployment.findFirstOrThrow({
    where: { projectId: project.id, role: "ACTIVE" },
  });
  for (const action of ["stop", "remove"]) {
    expect(
      (await post(path + "/" + d.id + "/" + action, {})).ok(),
    ).toBeTruthy();
    await expect
      .poll(
        async () =>
          (await db.deployment.findUniqueOrThrow({ where: { id: d.id } }))
            .action,
        { timeout: 20000 },
      )
      .toBeNull();
  }
  await db.user.delete({ where: { email } });
  await db.$disconnect();
});
