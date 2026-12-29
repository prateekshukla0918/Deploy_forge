import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../apps/api/src/config";
import { PrismaClient } from "@prisma/client";
const email = randomUUID() + "@example.com",
  password = randomUUID();
test.afterAll(async () => {
  const db = new PrismaClient();
  await db.user.deleteMany({ where: { email } });
  await db.$disconnect();
});
test("protected dashboard, loading, empty workspace, CRUD and logout", async ({
  page,
}) => {
  test.setTimeout(105000);
  const inspect = async (name: string) => {
    await expect(page.locator("main h1").first()).toBeVisible();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 990 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
          message: name + " at " + width,
        })
        .toBeLessThanOrEqual(width);
      await page.screenshot({
        path: ".local/phase8/ui/" + name + "-" + width + ".png",
        fullPage: true,
      });
    }
    console.log("Viewport check", name);
  };
  const click = (name: string) =>
    page
      .getByRole("button", { name, exact: true })
      .filter({ visible: true })
      .click();
  const fill = (name: string, value: string) =>
    page.getByLabel(name, { exact: true }).fill(value);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await inspect("home");
  await page.getByRole("link", { name: "Log in" }).click();
  await inspect("login");
  await page.getByText("Create an account").click();
  await inspect("register");
  await fill("Name", "Test Developer");
  await fill("Email", email);
  await fill("Password", password);
  await click("Create account");
  await expect(page).toHaveURL(/\/login$/);
  await fill("Email", email);
  await fill("Password", password);
  let release!: () => void;
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/projects",
    async (route) => {
      await pause;
      await route.continue();
    },
    { times: 1 },
  );
  await click("Log in");
  await expect(page.getByText("Loading projects…")).toBeVisible();
  release();
  await expect(page.getByText("No projects yet")).toBeVisible();
  await inspect("dashboard");
  for (const [title, path] of Object.entries({
    Projects: "projects",
    Infrastructure: "infrastructure",
    "Cloud Infrastructure": "cloud",
    Observability: "observability",
    "Resilience Lab": "resilience",
    Incidents: "incidents",
    Settings: "settings",
    Overview: "dashboard",
  })) {
    await page
      .getByRole("navigation")
      .getByRole("link", { name: title, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp("/" + path + "$"));
    await inspect(path);
    if (path === "settings") {
      await fill("Display name", "Release operator");
      await click("Save changes");
      await expect(page.locator("aside")).toContainText("Release operator");
      await page.reload();
      await expect(page.getByLabel("Display name")).toHaveValue(
        "Release operator",
      );
    }
  }
  await page.getByText("New project").click();
  await inspect("new-project");
  await fill("GitHub repository URL", "https://github.com/octocat/Hello-World");
  if (process.env.TEST_LIVE_GITHUB === "1") {
    await click("Import from GitHub");
    await expect(page.getByLabel("Project name")).toHaveValue("Hello-World", {
      timeout: 12000,
    });
  }
  await fill("Project name", "First site");
  await fill("Framework", "Static");
  await click("Create project");
  await expect(page.getByRole("heading", { name: "First site" })).toBeVisible();
  await expect(page.getByText("Not deployed")).toBeVisible();
  await inspect("project");
  await page.getByRole("link", { name: "Deployments" }).click();
  await expect(page.getByText(/No deployments yet/)).toBeVisible();
  await click("New deployment");
  await inspect("deployments");
  await click("Close configuration");
  await page.getByRole("link", { name: /First site/ }).click();
  await click("Edit project");
  await click("Cancel");
  await click("Edit project");
  await fill("Project name", "Updated site");
  await click("Save changes");
  await expect(
    page.getByRole("heading", { name: "Updated site" }),
  ).toBeVisible();
  await page.getByRole("navigation").getByText("Projects").click();
  await fill("Search projects", "nonexistent");
  await expect(page.getByText(/No matching/)).toBeVisible();
  await fill("Search projects", "Updated");
  await page.getByLabel("Filter framework").selectOption("Static");
  await page.getByText("Updated site").click();
  await click("Delete project");
  await click("Cancel");
  await click("Delete project");
  await click("Confirm delete");
  await expect(page.getByText("No projects yet")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await click("Log out");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/login$/);
});
