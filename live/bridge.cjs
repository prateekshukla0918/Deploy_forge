const { createServer } = require("node:http");
const { timingSafeEqual, createHmac, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const { ready, enabled } = require("./health.cjs");
const { root, secret, fail, run, expire } = require("./engine.cjs");
const key = secret("signing");
const proof = (x) => createHmac("sha256", key).update(x).digest("hex");
const match = (a, b) =>
  /^[0-9a-f]{64}$/.test(a) &&
  a.length === 64 &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const seen = new Map(),
  sessions = new Map(),
  counts = new Map();
const limit = (name, count, window = 60000) => {
  let entry = counts.get(name);
  if (!entry || entry.until <= Date.now())
    counts.set(name, (entry = { count: 0, until: Date.now() + window }));
  if (++entry.count > count)
    fail(429, "Rate limit reached. Please try again later.");
};
async function dispatch({ client, token, body }) {
  const { action } = body;
  const generation = fs.statSync(root + "enabled").mtimeMs;
  limit("all", 480);
  limit(client, 80);
  if (action === "status") return await ready();
  if (action === "logout") {
    sessions.delete(token);
    return { ok: true };
  }
  if (action === "login" || action === "start") {
    limit("auth:" + client, 5);
    limit("auth", 30);
    if (typeof body.key !== "string" || !match(body.key, secret("operator")))
      fail(401, "Invalid operator key.");
    if (action === "start") {
      limit("start", 1, 90000);
      fs.writeFileSync(root + "start", "1");
      return { state: "starting" };
    }
  } else if (
    !(sessions.get(token)?.until > Date.now()) ||
    sessions.get(token).generation !== generation
  )
    fail(401, "Operator sign-in required.");
  const status = await ready();
  if (
    fs.statSync(root + "enabled", { throwIfNoEntry: false })?.mtimeMs !==
    generation
  )
    fail(401, "Access disabled.");
  if (status.state !== "online") return status;
  if (action === "login") {
    const session = randomBytes(32).toString("hex");
    if (sessions.size >= 4) sessions.delete(sessions.keys().next().value);
    sessions.set(session, { until: Date.now() + 1800000, generation });
    return { session, state: "online" };
  }
  if (action !== "view") {
    limit("change", 12);
    if (["deploy", "rollback", "experiment", "prepare"].includes(action))
      limit("build", 20, 3600000);
  }
  if (action === "clean") fs.writeFileSync(root + "cleanup", "1");
  if (
    action !== "view" &&
    action !== "clean" &&
    fs.existsSync(root + "cleanup")
  )
    fail(409, "Cleanup in progress.");
  const result = await run(body);
  return { state: "online", ...result };
}
const app = createServer(
  { maxHeaderSize: 8192, requestTimeout: 6000, headersTimeout: 5000 },
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const deny = () => res.writeHead(403).end();
    const signature = req.headers["x-df-proof"];
    if (
      !enabled() ||
      req.method !== "POST" ||
      req.url !== "/live" ||
      !signature ||
      req.headers.origin ||
      req.headers["content-type"] !== "application/json" ||
      Number(req.headers["content-length"]) > 1500
    )
      return deny();
    let envelope;
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        if (raw.length > 1500) return deny();
      }
      if (!match(signature, proof(raw))) return deny();
      envelope = JSON.parse(raw);
      const { time, nonce } = envelope;
      if (
        !Number.isSafeInteger(time) ||
        Math.abs(Date.now() - time) > 30000 ||
        !/^[a-f0-9]{32}$/.test(nonce) ||
        seen.has(nonce)
      )
        return deny();
      seen.set(nonce, Date.now() + 65000);
    } catch {
      return deny();
    }
    function send(code, data) {
      const raw = JSON.stringify(data);
      res.writeHead(code, {
        "Content-Type": "application/json",
        "X-DF-Proof": proof(envelope.nonce + "." + code + "." + raw),
      });
      res.end(raw);
    }
    try {
      send(200, await dispatch(envelope));
    } catch (e) {
      if (!e.public) console.error("Local operation failed", e.name);
      send(e.public ? e.status : 503, {
        error: e.public ? e.message : "Engine unavailable. Retry shortly.",
      });
    }
  },
);
app.maxConnections = 48;
app.setTimeout(14000, (s) => s.destroy());
process.umask(0o077);
app.listen(4187, "127.0.0.1");
setInterval(() => {
  for (const map of [seen, sessions, counts])
    for (const [k, v] of map) if ((v.until ?? v) <= Date.now()) map.delete(k);
  if (!enabled()) sessions.clear();
}, 15000).unref();
setInterval(() => {
  void expire().catch(() => {});
}, 4000).unref();
