// Non-destructive public smoke checks. Uses a fresh, unauthenticated Chrome context.
const { chromium } = require("@playwright/test"),
  assert = require("node:assert/strict");
const base = "https://deployforge-portfolio-six.vercel.app";
const state = process.argv[2];
assert(["online", "offline", "degraded", "starting"].includes(state));
async function smoke() {
  const headers = {
    "content-type": "application/json",
    origin: base,
    "x-df-live": "1",
  };
  const send = (action, origin = base) =>
    fetch(base + "/api/live", {
      method: "POST",
      headers: { ...headers, origin },
      body: JSON.stringify({ action }),
    });
  assert.equal((await send("deploy")).status, 401);
  assert.equal(
    (await send("status", "https://unauthorized.invalid")).status,
    403,
  );
  assert.equal((await send("exec")).status, 400);
  const status = await send("status");
  assert.match(status.headers.get("cache-control"), /no-store/);
  const data = await status.json();
  console.log("Vercel response", data.state, data.checks ?? "");
  assert.equal(data.state, state);
  if (state === "online")
    for (const check of [
      "api",
      "postgres",
      "worker",
      "docker",
      "redis",
      "nginx",
    ])
      assert.equal(data.checks[check], true);
  const chrome = await chromium.launch({ channel: "chrome" });
  try {
    for (const [width, height] of [
      [1440, 960],
      [390, 844],
    ]) {
      const page = await chrome.newPage({
        viewport: { width, height },
        reducedMotion: "reduce",
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => {
        if (new URL(r.url()).origin !== base)
          errors.push("Unexpected dependency");
      });
      page.on("response", (r) => {
        if (r.status() >= 400) errors.push(r.status());
      });
      await page.goto(base + "/#live");
      await page.waitForSelector('#availability[data-state="' + state + '"]', {
        timeout: 11000,
      });
      assert.equal(
        await page.locator("#launch").isEnabled(),
        state === "online",
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      if (state === "offline") {
        assert.equal(
          await page.locator("#availability-text").innerText(),
          "Live deployment engine is currently offline. Explore the project showcase and verified deployment results below.",
        );
        await page.locator("#retry").click();
        await page.waitForSelector('#availability[data-state="offline"]');
      }
      if (state === "online") {
        const recheck = page.waitForResponse(
          (r) =>
            r.url() === base + "/api/live" &&
            r.request().postDataJSON().action === "status",
        );
        await page.locator("#launch").click();
        await recheck;
        await page.locator("#operator").waitFor();
        await page.locator("#dismiss").click();
      }
      await page.screenshot({
        path: ".local/live/" + state + "-" + width + ".png",
      });
      assert.equal(await page.getByRole("tab").count(), 5);
      for (const tab of await page.getByRole("tab").all()) {
        await tab.click();
        const image = page.getByRole("tabpanel").locator("img");
        await image.evaluate((el) => el.decode());
        assert(await image.evaluate((el) => el.naturalWidth >= 1280));
      }
      await page.locator(".expand").click();
      await page.locator("dialog[open] img").evaluate((el) => el.decode());
      await page.locator("#next").click();
      assert.match(
        await page.locator("#viewer-title").textContent(),
        /Infrastructure/,
      );
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#results article").count(), 3);
      assert.equal(await page.locator("#architecture li").count(), 4);
      assert.deepEqual(errors, []);
      console.log(
        width,
        state,
        "launch gating, navigation, original captures, full viewer, evidence, architecture and same-origin checks passed",
      );
      await page.close();
    }
  } finally {
    await chrome.close();
  }
}
smoke().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
