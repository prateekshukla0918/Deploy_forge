// Opt-in, real public test. Only use on an idle, disposable live demo account.
// Does not control any of the operator's other projects.
const { chromium } = require("@playwright/test");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const base = "https://deployforge-portfolio-six.vercel.app";
const { setTimeout: wait } = require("node:timers/promises");
async function run() {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
    reducedMotion: "reduce",
  });
  const errors = [];
  let view,
    serial = 0;
  page.on("pageerror", () => errors.push("Browser script error"));
  page.on("response", async (r) => {
    if (
      r.url() !== base + "/api/live" ||
      r.request().postDataJSON().action !== "view"
    )
      return;
    const next = await r.json().catch(() => null);
    if (next?.releases) {
      view = next;
      serial++;
    }
  });
  async function until(test, seconds = 130) {
    const deadline = Date.now() + seconds * 1000;
    let prior;
    while (Date.now() < deadline) {
      if (view) {
        const d = view.releases[0];
        const summary = [
          d?.version,
          d?.phase,
          view.traffic?.status,
          view.traffic?.version,
          view.busy,
          view.cleaning,
          view.lab?.report?.state,
        ].join(" ");
        if (summary !== prior) console.log("Dashboard", summary);
        prior = summary;
        if (test(view)) return view;
      }
      if (await page.locator("#loss").isVisible())
        throw Error("Public session lost");
      await wait(700);
    }
    throw Error("Timed out waiting for the real dashboard");
  }
  const click = async (id, action) => {
    const request = page.waitForResponse(
      (r) =>
        r.url() === base + "/api/live" &&
        r.request().postDataJSON().action === action,
      { timeout: 18000 },
    );
    const [response] = await Promise.all([
      request,
      page.locator("#" + id + ":enabled").press("Enter", { timeout: 14000 }),
    ]);
    assert.equal(
      response.status(),
      200,
      "HTTP " + response.status() + " for " + action,
    );
    const data = await response.json();
    assert.equal(data.state, "online", "Lost engine during " + action);
    return data;
  };
  try {
    await page.goto(base + "/#live");
    await page.locator("#launch:enabled").waitFor({ timeout: 10000 });
    await click("launch", "status");
    assert.equal(page.url(), base + "/#live");
    const key = fs.readFileSync(".local/live/operator", "utf8").trim();
    await page.locator("#operator").waitFor({ timeout: 12000 });
    await page.locator("#access").waitFor();
    await page.locator("#access").fill(key);
    const [login] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url() === base + "/api/live" &&
          r.request().postDataJSON().action === "login",
      ),
      page.locator("#operator button[type=submit]").click(),
    ]);
    assert.equal(login.status(), 200, "Operator authentication failed");
    assert(!("session" in (await login.json())));
    const cookie = (await page.context().cookies()).find(
      (c) => c.name === "__Host-df-live",
    );
    assert(cookie?.secure && cookie.httpOnly && cookie.sameSite === "Strict");
    await until((v) => !!v.project, 20);
    const bad = await page.context().request.post(base + "/api/live", {
      headers: { origin: base, "x-df-live": "1" },
      data: { action: "deploy", version: 1, repository: "unapproved" },
    });
    assert.equal(bad.status(), 400);
    console.log(
      "Authentication, protected cookie and repository restriction passed",
    );
    assert(
      !view.busy && !view.traffic && !view.cleaning,
      "Demo project is not empty. Inspect before running.",
    );
    for (const version of [1, 2, 4]) {
      await page.selectOption("#version", String(version));
      const result = await click("deploy", "deploy");
      assert(result.accepted);
      await until((v) => {
        const d = v.releases[0];
        if (d?.id !== result.accepted) return false;
        if (d.phase === "REJECTED") throw Error("Release rejected");
        return (
          !v.busy &&
          d.phase === (version === 4 ? "ROLLED_BACK" : "STABLE") &&
          v.traffic?.status === 200 &&
          Number(v.traffic.version) === (version === 4 ? 2 : version) &&
          v.traffic.release === v.releases.find((d) => d.role === "ACTIVE")?.id
        );
      });
      assert(view.logs.some((l) => l.source === "build"));
      assert((await page.locator("#log").innerText()).includes("build"));
      assert((await page.locator("#history tr").count()) >= 1);
      console.log(
        "Verified V" + version,
        view.releases[0].phase,
        "served V" + view.traffic.version,
        "build log count",
        view.logs.filter((l) => l.source === "build").length,
      );
      if (version === 2) {
        await until((v) => !v.infra.stale && v.infra.status === "running", 25);
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          390,
        );
        await page.setViewportSize({ width: 1280, height: 850 });
      }
    }
    const confirmed = await click("cleanup", "clean");
    assert(confirmed.cleaning);
    await until(
      (v) =>
        !v.cleaning &&
        !v.busy &&
        !v.traffic &&
        v.releases.every((d) => d.role === "RETIRED"),
    );
    assert(serial >= 6);
    await page.locator("#logout").click();
    await page.locator("#workspace").waitFor({ state: "hidden" });
    assert.equal(errors.length, 0);
    console.log(
      "Public app release, log, switch, automatic rollback and cleanup PASS",
    );
  } finally {
    await browser.close();
  }
}
if (process.argv[2] !== "--disposable")
  throw Error("Specify --disposable only with an idle demo account");
run().catch((e) => {
  console.error(e.message.split("\n")[0].slice(0, 170));
  process.exitCode = 1;
});
