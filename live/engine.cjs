// Only these fixed operations can reach the existing local API. No pass-through routes.
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { route } = require("./health.cjs");
const root = ".local/live/";
const secret = (name) => fs.readFileSync(root + name, "utf8").trim();
const pins = JSON.parse(secret("pins.json"));
const password = secret("account");
const email =
  "live-" +
  createHash("sha256").update(password).digest("hex").slice(0, 20) +
  "@example.invalid";
const repo = "https://github.com/deployforge-local/demo";
const origin = require("dotenv").parse(fs.readFileSync(".env")).APP_ORIGIN;
const { z } = require("zod");
const kinds = [
  "terminate",
  "missing",
  "unhealthy",
  "cpu",
  "memory",
  "latency",
  "deployment",
];
const schema = z.discriminatedUnion("action", [
  ...["view", "clean", "prepare", "rollback"].map((action) =>
    z.object({ action: z.literal(action) }).strict(),
  ),
  z
    .object({
      action: z.literal("deploy"),
      version: z.number().int().min(1).max(4),
    })
    .strict(),
  z.object({ action: z.literal("experiment"), kind: z.enum(kinds) }).strict(),
]);
const fail = (status, message) => {
  throw Object.assign(new Error(message), { public: true, status });
};
const valid = (id) => z.uuid().parse(id);
let cookie = "",
  busy = false,
  preparing = false,
  preparationError = false;
async function api(path, data, allow = []) {
  const r = await fetch("http://127.0.0.1:4000/api/" + path, {
    method: data ? "POST" : "GET",
    headers: { origin, "content-type": "application/json", cookie },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(3500),
    redirect: "error",
  });
  if (!r.ok && !allow.includes(r.status)) {
    if (r.status === 401) cookie = "";
    if (r.status === 409)
      fail(
        409,
        "Operation unavailable. Check the current release and recovery cooldown.",
      );
    fail(503, "Local API unavailable. Retry after the engine recovers.");
  }
  if (path === "login" && r.ok) {
    cookie = r.headers.get("set-cookie")?.split(";")[0];
    if (!/^(?:__Host-)?forge=[a-f0-9]{64}$/.test(cookie || ""))
      fail(503, "Engine authentication unavailable.");
  }
  return r.status === 204 ? null : r.json();
}
async function login() {
  if (cookie) return;
  if (!fs.existsSync(root + "registered")) {
    await api(
      "register",
      { email, password, name: "Live demo operator" },
      [409],
    );
  }
  await api("login", { email, password });
  fs.writeFileSync(root + "registered", "1", { mode: 0o600 });
}
async function projects(create = false) {
  const rows = await api("projects");
  if (
    rows.length > 2 ||
    rows.some(
      (p) =>
        p.repositoryUrl !== repo ||
        p.branch !== "main" ||
        !["Live demo", "Beacon · Disposable lab"].includes(p.name),
    )
  )
    fail(409, "Unexpected demo account configuration.");
  let p = rows.find((p) => !p.labApprovedAt);
  if (!p && create)
    p = await api("projects", {
      name: "Live demo",
      repositoryUrl: repo,
      branch: "main",
      framework: "Node",
    });
  return { p, rows };
}
const base = (p) => "projects/" + valid(p.id);
const history = (p) => api(base(p) + "/deployments");
const command = (p, d, op) =>
  api(base(p) + "/deployments/" + valid(d.id) + "/" + op, {});
const available = (lab) =>
  !preparing &&
  !lab.runs.some((e) =>
    [
      "QUEUED",
      "PREPARING",
      "BASELINE",
      "RUNNING",
      "RECOVERING",
      "CLEANING",
    ].includes(e.state),
  );
function touch() {
  fs.writeFileSync(root + "activity", String(Date.now()), { mode: 0o600 });
}
function revisionsIntact() {
  for (let v = 1; v <= 4; v++)
    if (secret("../version-" + v + ".sha") !== pins[v])
      fail(409, "Demo revisions changed. Reverify the sample locally.");
}
async function view(p, lab, rows) {
  const [releases, logs, infra, traffic, report] = await Promise.all([
    history(p),
    api(base(p) + "/monitoring/logs?range=86400"),
    api(base(p) + "/infrastructure"),
    route(p.id),
    lab.runs[0] ? api("lab/" + valid(lab.runs[0].id)) : null,
  ]);
  const active = releases.find((d) => d.role === "ACTIVE");
  const runtime = infra.snapshot?.releases.find(
    (d) => d.id === active?.id,
  )?.runtime;
  const usage = infra.metrics?.[active?.id];
  const running = rows.some((project) =>
    project.deployments.some((d) =>
      ["BUILDING", "QUEUED", "CLONING", "STARTING", "HEALTH_CHECKING"].includes(
        d.stage,
      ),
    ),
  );
  return {
    cleaning: fs.existsSync(root + "cleanup"),
    project: p.name,
    preparing,
    preparationError,
    busy: running || !available(lab) || releases.some((d) => d.action),
    releases: releases.slice(0, 25).map((d) => ({
      id: d.id,
      version: Object.keys(pins).find((n) => pins[n] === d.sha),
      sha: d.sha.slice(0, 8),
      stage: d.stage,
      role: d.role,
      phase: d.phase,
      health: d.condition,
      rollback: d.rollback,
      createdAt: d.createdAt,
      canRollback: d.role === "PREVIOUS" && d.stage === "STOPPED" && !!d.image,
    })),
    traffic:
      traffic.id && releases.some((d) => d.id === traffic.id)
        ? {
            status: traffic.status,
            version: traffic.version,
            release: traffic.id,
          }
        : null,
    logs: logs
      .slice(0, 70)
      .reverse()
      .map((l) => ({
        time: l.time,
        source: l.source,
        message: l.message.slice(0, 480),
      })),
    infra: {
      stale: infra.stale,
      observed: infra.observedAt,
      status: runtime?.status,
      usage,
      containers: infra.snapshot?.releases.filter((d) => d.runtime).length,
    },
    lab: {
      ready: lab.projects[0]?.ready,
      standby: lab.projects[0]?.standby,
      report: report && {
        kind: report.kind,
        state: report.state,
        recovery: report.recoveryMs,
        downtime: report.downtimeMs,
        after: report.stats.After,
        failed: report.stats.All.failed,
      },
    },
  };
}
async function run(input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) fail(400, "Select an approved sample action.");
  const { action, version, kind } = parsed.data;
  if (busy) fail(409, "Wait for the previous request.");
  busy = true;
  try {
    await login();
    const { p, rows } = await projects(action !== "clean");
    const lab = await api("lab");
    if (action === "view") return await view(p, lab, rows);
    if (!available(lab)) fail(409, "A lab operation is in progress.");
    const all = await Promise.all(rows.map(history));
    if (all.flat().some((d) => d.action))
      fail(409, "A release operation is in progress.");
    if (action === "clean") {
      const target = await cleanStep(rows, all);
      if (!target) fs.rmSync(root + "activity", { force: true });
      return { cleaning: target };
    }
    revisionsIntact();
    const releases = p ? await history(p) : [];
    touch();
    if (action === "deploy") {
      if (
        version > 2 &&
        !releases.some(
          (d) =>
            d.role === "ACTIVE" &&
            d.phase === "STABLE" &&
            d.condition === "HEALTHY",
        )
      )
        fail(409, "Deploy a healthy release first.");
      if (releases.filter((d) => d.container || d.image).length > 2)
        fail(409, "Waiting for expired releases to be removed.");
      const d = await api(base(p) + "/deployments", {
        branch: "main",
        sha: pins[version],
        config: {
          port: 8080,
          path: "/health",
          cpu: 0.5,
          memory: 128,
          interval: 1,
          failures: 2,
          stabilize: 6,
          startup: 10,
          build: 75,
        },
      });
      return { accepted: d.id };
    }
    if (action === "rollback") {
      const target = releases.find(
        (d) => d.role === "PREVIOUS" && d.stage === "STOPPED" && d.image,
      );
      if (!target) fail(409, "No standby release is available.");
      await command(p, target, "rollback");
      return { accepted: target.id };
    }
    if (action === "prepare") {
      if (lab.projects[0]?.ready && lab.projects[0]?.standby)
        fail(409, "The disposable release pair is already prepared.");
      preparing = true;
      preparationError = false;
      execFile(
        process.execPath,
        ["apps/api/dist/lab-provision.js", email],
        { timeout: 195000, maxBuffer: 16384 },
        (error) => {
          preparing = false;
          preparationError = !!error;
        },
      );
      return { accepted: true };
    }
    const target = lab.projects[0];
    if (!target?.ready) fail(409, "Prepare the disposable lab first.");
    await api("lab", { projectId: target.id, kind, seconds: 8, confirm: true });
    return { accepted: true };
  } finally {
    busy = false;
  }
}
// Stop and remove only releases scoped by the randomly provisioned account.
// The existing worker also checks Docker labels and container identities.
async function cleanStep(rows, all) {
  for (const [index, p] of rows.entries()) {
    const releases = all[index];
    const active = releases.find(
      (d) => d.stage === "RUNNING" && d.role === "ACTIVE",
    );
    if (active) {
      await command(p, active, "stop");
      return true;
    }
    const retired = releases.find(
      (d) =>
        (d.container || d.image) &&
        ["STOPPED", "FAILED", "CANCELLED"].includes(d.stage),
    );
    if (retired) {
      await command(p, retired, "remove");
      return true;
    }
  }
  return false;
}
async function expire() {
  if (
    busy ||
    preparing ||
    (!fs.existsSync(root + "activity") && !fs.existsSync(root + "cleanup"))
  )
    return;
  if (
    !fs.existsSync(root + "cleanup") &&
    Date.now() - Number(secret("activity")) < 30 * 60000
  )
    return;
  if (!fs.existsSync(root + "cleanup")) fs.writeFileSync(root + "cleanup", "1");
  if (!(await run({ action: "clean" })).cleaning)
    fs.rmSync(root + "cleanup", { force: true });
}
module.exports = { run, expire, fail, secret, root };
