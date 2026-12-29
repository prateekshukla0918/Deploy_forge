import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../apps/api/src/config";
import { PrismaClient } from "@prisma/client";
test("deploy local Git demo, follow SSE, open app and stop", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.LOCAL_DEMO !== "1",
    "Requires prepared local demo and worker",
  );
  test.setTimeout(90000);
  const email = randomUUID() + "@example.com",
    password = randomUUID();
  const headers = { Origin: "http://127.0.0.1:3100" };
  const data = { email, password, name: "Browser test" };
  expect(
    (await request.post("/api/register", { headers, data })).ok(),
  ).toBeTruthy();
  await request.post("/api/login", { headers, data });
  const project = await (
    await request.post("/api/projects", {
      headers,
      data: {
        name: "Trusted demo",
        branch: "main",
        repositoryUrl: "https://github.com/deployforge-local/demo",
        framework: "Node",
      },
    })
  ).json();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await click("Log in");
  await page.getByText("Trusted demo").click();
  await page.getByRole("link", { name: "Deployments" }).click();
  await click("New deployment");
  await click("Resolve latest commit");
  await expect(page.getByLabel("Commit SHA")).toHaveValue(/^[0-9a-f]{40}$/);
  await click("Deploy");
  await expect(
    page.getByText("Demo listening on 8080", { exact: false }),
  ).toBeVisible({ timeout: 45000 });
  const popup = page.waitForEvent("popup");
  await page.getByText("Open application").click();
  const app = await popup;
  await expect(app.locator("body")).toContainText("DeployForge demo");
  await app.close();
  await page.reload();
  await expect(page.getByText("Deployment history")).toBeVisible();
  page.once("dialog", (dialog) => dialog.dismiss());
  await click("Stop");
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await click("Stop");
  await expect(
    page.getByRole("button", { name: "Restart", exact: true }),
  ).toBeVisible({ timeout: 20000 });
  page.once("dialog", (dialog) => dialog.accept());
  await click("Remove");
  await expect
    .poll(
      async () => {
        const list = await (
          await request.get("/api/projects/" + project.id + "/deployments")
        ).json();
        return list[0].container;
      },
      { timeout: 15000 },
    )
    .toBeNull();
  await page.close();
  const db = new PrismaClient();
  await db.user.delete({ where: { email } });
  await db.$disconnect();
});
