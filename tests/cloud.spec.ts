import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { db, sleep } from "../apps/api/src/runtime";
import { inspectLocal } from "../apps/api/src/iac/plan";
import { demo } from "../apps/api/src/engine";
test("visual AWS configuration and reviewed local Terraform lifecycle", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.TEST_IAC !== "1",
    "Requires compiler, offline providers and isolated IaC worker",
  );
  test.setTimeout(240000);
  const headers = { Origin: "http://127.0.0.1:3100" };
  const password = randomUUID(),
    email = randomUUID().slice(0, 8) + "@example.invalid";
  const post = (path: string, data: object) =>
    request.post("/api/" + path, { headers, data });
  const data = { name: "Stack operator", email, password };
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const text = (label: string) =>
    page.getByText(label, { exact: true }).first();
  const label = (name: string) => page.getByLabel(name, { exact: true });
  const visible = (what: string) =>
    expect(text(what)).toBeVisible({ timeout: 45000 });
  let projectId = "";
  try {
    expect((await post("register", data)).status()).toBe(201);
    expect((await post("login", data)).status()).toBe(200);
    projectId = (
      await (
        await post("projects", {
          name: "Northwind API",
          repositoryUrl: demo,
          branch: "main",
          framework: "Node",
        })
      ).json()
    ).id;
    await page.setViewportSize({ width: 1560, height: 1040 });
    await page.goto("/login");
    await label("Email").fill(email);
    await label("Password").fill(password);
    await btn("Log in").click();
    await page.getByRole("link", { name: "Cloud Infrastructure" }).click();
    await btn("New stack").click();
    await btn("AWS").click();
    await label("Infrastructure name").fill("northwind-cloud");
    await label("VPC CIDR").fill("10.55.0.0/16");
    await btn("Public subnet").click();
    await label("Subnet CIDR").fill("10.55.1.0/24");
    await btn("EC2 instance").click();
    await label("Encrypted storage (GiB)").fill("12");
    await expect(page.locator(".react-flow__node")).toHaveCount(7);
    await expect(page.locator(".react-flow__edge")).toHaveCount(10);
    await btn("Create stack").click();
    await expect(btn("Terraform")).toBeVisible();
    await page.reload();
    await btn("EC2 instance").click();
    await expect(label("Encrypted storage (GiB)")).toHaveValue("12");
    await expect(
      page
        .locator(".react-flow__node")
        .filter({ hasText: "Public subnet" })
        .first(),
    ).toContainText("10.55.1.0/24");
    await expect(
      page.locator(".react-flow__node").filter({ hasText: "EC2 instance" }),
    ).toContainText("12 GiB");
    await page.screenshot({
      path: "screenshots/cloud-aws.png",
      fullPage: true,
    });
    await btn("Terraform").click();
    await expect(page.locator("pre code")).toContainText(
      "aws_route_table_association.public",
    );
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download ZIP" }).click();
    const files = unzipSync(readFileSync(await (await download).path()));
    expect(Object.keys(files).sort()).toEqual([
      "main.tf",
      "outputs.tf",
      "providers.tf",
      "terraform.tfvars.example",
      "variables.tf",
    ]);
    expect(strFromU8(files["variables.tf"])).toContain("10.55.1.0/24");
    await btn("Validate").click();
    await visible("SUCCEEDED");
    await expect(btn("Generate plan")).toBeDisabled();
    await page.getByRole("link", { name: "All stacks" }).click();
    await btn("New stack").click();
    await btn("Local Docker").click();
    await label("Infrastructure name").fill("northwind-local");
    await label("Memory (MiB)").fill("104");
    await btn("Create stack").click();
    await btn("Terraform").click();
    const stackId = new URL(page.url()).searchParams.get("stack")!;
    await expect(page.locator("pre code")).toContainText("docker_container");
    await btn("Validate").click();
    await visible("SUCCEEDED");
    await btn("Generate plan").click();
    await visible("PLAN READY");
    await expect(btn("Apply reviewed plan")).toHaveCount(0);
    await page.screenshot({
      path: "screenshots/cloud-plan.png",
      fullPage: true,
    });
    await btn("Mark plan reviewed").click();
    page.once("dialog", (d) => d.dismiss());
    await btn("Apply reviewed plan").click();
    await expect(btn("Apply reviewed plan")).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await btn("Apply reviewed plan").click();
    await visible("PROVISIONED");
    await btn("View resources").click();
    const observed = await inspectLocal(stackId);
    expect(observed.containers).toHaveLength(1);
    await visible(observed.containers[0].Id);
    await page.screenshot({
      path: "screenshots/cloud-resources.png",
      fullPage: true,
    });
    await btn("Check drift").click();
    await visible("Observed drift · 0");
    await btn("Plan destroy").click();
    await visible("Destroy plan · r1");
    await btn("Mark plan reviewed").click();
    page.once("dialog", (d) => d.accept());
    await btn("Destroy stack").click();
    await visible("DESTROYED");
    await btn("History").click();
    await expect(page.locator("summary").first()).toContainText("destroy");
    await page.locator("summary").first().click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    expect(await inspectLocal(stackId)).toEqual({
      containers: [],
      images: [],
      networks: [],
    });
    page.once("dialog", (dialog) => dialog.accept());
    await btn("Remove stack history").click();
    await expect(page).toHaveURL(/\/cloud$/);
    expect(await db.stack.count({ where: { id: stackId } })).toBe(0);
    console.log(
      "Verified browser stack",
      stackId,
      "AWS validation and ZIP, clean refresh and local destroy",
    );
  } finally {
    await page.close();
    if (projectId) {
      const idle = async (id: string) => {
        for (let i = 0; i < 120; i++) {
          const row = await db.stack.findUniqueOrThrow({ where: { id } });
          if (!row.busy) return row;
          await sleep(500);
        }
        throw Error("Stack operation still active");
      };
      for (const row of await db.stack.findMany({ where: { projectId } })) {
        const path = "cloud/" + row.id;
        let s = await idle(row.id);
        if (
          row.provider === "local" &&
          s.status !== "DESTROYED" &&
          (await db.stackRun.count({
            where: { stackId: s.id, operation: "apply" },
          }))
        ) {
          const revision = s.revision;
          expect(
            (
              await post(path + "/runs", {
                revision,
                operation: "destroy-plan",
              })
            ).status(),
          ).toBe(202);
          s = await idle(row.id);
          const planId = s.readyPlan;
          expect((await post(path + "/review", { planId })).status()).toBe(204);
          expect(
            (
              await post(path + "/runs", {
                revision,
                operation: "destroy",
                confirm: true,
                planId,
              })
            ).status(),
          ).toBe(202);
          s = await idle(row.id);
          expect(s.status).toBe("DESTROYED");
        }
        expect(
          (await request.delete("/api/" + path, { headers })).status(),
        ).toBe(204);
      }
      await db.user.delete({ where: { email } });
    }
    await db.$disconnect();
  }
});
