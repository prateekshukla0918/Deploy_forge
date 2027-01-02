const { spawn } = require("node:child_process");
const fs = require("node:fs");
const { createConnection } = require("node:net");
const { ready } = require("./health.cjs");
const dir = ".local/live/";
const flag = (name) => fs.existsSync(dir + name);
const mark = (name) => fs.writeFileSync(dir + name, "1");
const clear = (name) => fs.rmSync(dir + name, { force: true });
const children = new Map(),
  last = new Map();
let stopping = false,
  checking = false,
  unhealthy = 0;
process.umask(0o077);
function listening(port) {
  return new Promise((resolve) => {
    const s = createConnection(port, "127.0.0.1");
    function done(ok) {
      s.destroy();
      resolve(ok);
    }
    s.once("connect", () => done(true))
      .on("error", () => done(false))
      .setTimeout(800, () => done(false));
  });
}
function start(name, cmd, args, extra = {}) {
  if (
    stopping ||
    children.has(name) ||
    Date.now() - (last.get(name) || 0) < 5000
  )
    return;
  last.set(name, Date.now());
  const child = spawn(cmd, args, {
    env: { ...process.env, DEPLOYFORGE_LIVE: "1" },
    stdio: ["ignore", "ignore", "inherit"],
    ...extra,
  });
  children.set(name, child);
  fs.writeFileSync(dir + name + ".pid", String(child.pid));
  child.on("error", (e) => console.error(name, e.code));
  child.on("close", () => {
    children.delete(name);
    clear(name + ".pid");
  });
}
function recover() {
  if (children.has("services")) return;
  mark("starting");
  start("services", "/bin/sh", ["live/services.sh"], { timeout: 110000 });
}
async function tick() {
  if (checking || stopping) return;
  checking = true;
  try {
    start("bridge", "/bin/sh", [
      "scripts/service.sh",
      process.execPath,
      "live/bridge.cjs",
    ]);
    if (flag("start")) {
      clear("start");
      clear("paused");
      recover();
    }
    for (const name of ["api", "worker"]) {
      if (flag("paused") || flag("pause-" + name)) {
        children.get(name)?.kill();
        continue;
      }
      if (children.has(name)) continue;
      if (await listening(name === "api" ? 4000 : 59101)) continue;
      if (name === "worker" && (await listening(59100))) continue;
      if (name === "api")
        start(name, "/bin/sh", [
          "scripts/service.sh",
          process.execPath,
          "apps/api/dist/server.js",
        ]);
      else start(name, process.execPath, ["apps/api/dist/worker.js"]);
    }
    if (!flag("paused") && Date.now() - (last.get("probe") || 0) > 10000) {
      last.set("probe", Date.now());
      const h = await ready();
      if (h.state === "online") {
        clear("starting");
        unhealthy = 0;
      } else if (
        !flag("pause-api") &&
        !flag("pause-worker") &&
        ++unhealthy >= 3 &&
        Date.now() - (last.get("services") || 0) > 120000
      ) {
        if (!h.checks.redis || !h.checks.postgres || !h.checks.docker)
          recover();
        if (!h.checks.nginx || !h.checks.worker) children.get("worker")?.kill();
        if (!h.checks.api) children.get("api")?.kill();
        unhealthy = 0;
      }
    }
  } finally {
    checking = false;
  }
}
for (const event of ["SIGTERM", "SIGINT"])
  process.once(event, () => {
    stopping = true;
    clearInterval(timer);
    for (const child of children.values()) child.kill();
    setTimeout(() => process.exit(), 8000).unref();
  });
const timer = setInterval(
  () => void tick().catch(() => console.error("Service check failed")),
  2500,
);
if (!flag("paused")) recover();
void tick();
