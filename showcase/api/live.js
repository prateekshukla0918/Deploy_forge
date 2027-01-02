// The only dynamic route in the portfolio. The tunnel address, signing key and
// operator sessions stay on the two servers. Never forward arbitrary HTTP.
const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const host = "deployforge-portfolio-six.vercel.app";
const cookie = "__Host-df-live";
const requests = new Map();
const commands = new Set([
  "status",
  "login",
  "logout",
  "start",
  "view",
  "deploy",
  "rollback",
  "prepare",
  "experiment",
  "clean",
]);
const sign = (key, value) =>
  createHmac("sha256", key).update(value).digest("hex");
function limit(id, count) {
  const now = Date.now();
  let item = requests.get(id);
  if (!item || item.until <= now) {
    if (requests.size >= 3000) requests.delete(requests.keys().next().value);
    requests.set(id, (item = { n: 0, until: now + 60000 }));
  }
  return ++item.n <= count;
}
module.exports = async function live(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Vercel-CDN-Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const send = (code, data) => {
    res.statusCode = code;
    res.end(JSON.stringify(data));
  };
  const offline = () => send(200, { state: "offline" });
  if (
    req.method !== "POST" ||
    req.headers.host !== host ||
    req.headers.origin !== "https://" + host ||
    req.headers["x-df-live"] !== "1" ||
    !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "") ||
    (req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin")
  )
    return send(403, { error: "Denied" });
  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    !commands.has(body.action) ||
    JSON.stringify(body).length > 500
  )
    return send(400, { error: "Invalid request" });
  const key = process.env.DF_LIVE_KEY,
    base = process.env.DF_LIVE_URL;
  if (
    !/^[a-f0-9]{64}$/.test(key || "") ||
    !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(base || "")
  )
    return offline();
  const client = sign(
    key,
    "client:" +
      String(
        req.headers["x-vercel-forwarded-for"] ||
          req.headers["x-real-ip"] ||
          "unknown",
      )
        .split(",")[0]
        .trim(),
  );
  if (
    !limit(client, 90) ||
    (["login", "start"].includes(body.action) && !limit(client + "/auth", 6))
  )
    return send(429, { error: "Please wait a minute." });
  const token =
    (req.headers.cookie || "").match(
      /(?:^|;\s*)__Host-df-live=([a-f0-9]{64})(?:;|$)/,
    )?.[1] || "";
  if (!["login", "start", "status", "logout"].includes(body.action) && !token)
    return send(401, { error: "Sign in to continue." });
  const nonce = randomBytes(16).toString("hex");
  const payload = JSON.stringify({
    time: Date.now(),
    nonce,
    client,
    token,
    body,
  });
  try {
    const response = await fetch(base + "/live", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        "x-df-proof": sign(key, payload),
      },
      body: payload,
      signal: AbortSignal.timeout(body.action === "status" ? 4500 : 11000),
    });
    const raw = await response.text();
    const proof = response.headers.get("x-df-proof") || "";
    if (
      !/^[a-f0-9]{64}$/.test(proof) ||
      !timingSafeEqual(
        Buffer.from(proof),
        Buffer.from(sign(key, nonce + "." + response.status + "." + raw)),
      )
    )
      return offline();
    const { session, ...data } = JSON.parse(raw);
    if (
      session &&
      body.action === "login" &&
      response.ok &&
      /^[a-f0-9]{64}$/.test(session)
    ) {
      res.setHeader(
        "Set-Cookie",
        cookie +
          "=" +
          session +
          "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=1800",
      );
    } else if (response.status === 401 || body.action === "logout") {
      res.setHeader(
        "Set-Cookie",
        cookie + "=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
      );
    }
    return send(response.status, data);
  } catch {
    return offline();
  }
};
