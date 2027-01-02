const { createConnection } = require("node:net");
const { request } = require("node:http");
const { existsSync, statSync } = require("node:fs");
const state = ".local/live/";
async function get(url) {
  const res = await fetch("http://127.0.0.1:" + url, {
    signal: AbortSignal.timeout(1800),
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok) throw Error("Unavailable");
  return res.json();
}
function redis() {
  return new Promise((resolve) => {
    const socket = createConnection(56379, "127.0.0.1", () =>
      socket.write("*1\r\n$4\r\nPING\r\n"),
    );
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket
      .setTimeout(1200, () => done(false))
      .on("error", () => done(false))
      .once("data", (data) => done(data.toString() === "+PONG\r\n"))
      .once("end", () => done(false));
  });
}
function route(id) {
  return new Promise((resolve) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: 18080,
        path: "/",
        headers: { host: id + ".localhost" },
        signal: AbortSignal.timeout(1300),
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (s) => {
          if (data.length < 150) data += s;
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            nginx: /^nginx\b/i.test(res.headers.server || ""),
            id: res.headers["x-deployforge-release"],
            version: data.match(/^DeployForge demo • Version ([1-4])$/)?.[1],
          }),
        );
        res.on("error", () => resolve({}));
      },
    );
    req.on("error", () => resolve({}));
    req.end();
  });
}
let pending;
function ready() {
  if (!pending)
    pending = (async () => {
      const [api, pg, queue, w, gw] = await Promise.all([
        get("4000/health").catch(() => null),
        get("4000/ready").catch(() => null),
        redis(),
        get("59101/ready").catch(() => null),
        route("unassigned"),
      ]);
      const checks = {
        api: api?.ok === true,
        postgres: pg?.ok === true,
        redis: queue,
        worker: w?.worker === true,
        docker: w?.docker === true,
        nginx: gw.status === 404 && gw.nginx,
      };
      const online = Object.values(checks).every(Boolean);
      const warming =
        (statSync(state + "starting", { throwIfNoEntry: false })?.mtimeMs ||
          0) >
        Date.now() - 120000;
      return {
        state: online ? "online" : warming ? "starting" : "degraded",
        checks,
      };
    })().finally(() => {
      pending = null;
    });
  return pending;
}
module.exports = { ready, route, enabled: () => existsSync(state + "enabled") };
