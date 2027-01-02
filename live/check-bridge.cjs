// Send real, signed loopback requests locally. Never print session material.
const assert = require("node:assert/strict");
const { request } = require("node:http");
const fs = require("node:fs");
const { randomBytes, createHmac } = require("node:crypto");
const dir = ".local/live/";
const read = (name) => fs.readFileSync(dir + name, "utf8").trim();
const hmac = (value) =>
  createHmac("sha256", read("signing")).update(value).digest("hex");
const client = hmac(randomBytes(32));
const nonce = () => randomBytes(16).toString("hex");
let token = "";
async function send(body, params = {}, invalid = false) {
  const env = {
    time: Date.now(),
    nonce: nonce(),
    client,
    token,
    body,
    ...params,
  };
  const raw = JSON.stringify(env);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        method: "POST",
        host: "127.0.0.1",
        port: 4187,
        path: "/live",
        headers: {
          "content-type": "application/json",
          "x-df-proof": invalid ? "bad" : hmac(raw),
        },
        signal: AbortSignal.timeout(15000),
      },
      (r) => {
        let result = "";
        r.setEncoding("utf8");
        r.on("data", (v) => (result += v));
        r.on("end", () => {
          if (r.statusCode === 403 && result === "")
            return resolve({ status: 403 });
          if (
            r.headers["x-df-proof"] !==
            hmac(env.nonce + "." + r.statusCode + "." + result)
          )
            return reject(Error("Response authentication failed"));
          resolve({ status: r.statusCode, ...JSON.parse(result) });
        });
      },
    );
    req.on("error", reject);
    req.end(raw);
  });
}
async function checks() {
  const status = { action: "status" };
  assert.equal((await send(status, {}, true)).status, 403);
  assert.equal((await send(status, { time: Date.now() - 60000 })).status, 403);
  const n = nonce();
  const h = await send(status, { nonce: n });
  assert.equal(h.state, "online");
  assert.equal((await send(status, { nonce: n })).status, 403);
  assert.equal((await send({ action: "deploy", version: 1 })).status, 401);
  assert.equal((await send({ action: "start", key: "x" })).status, 401);
  const auth = await send({ action: "login", key: read("operator") });
  assert.equal(auth.status, 200);
  token = auth.session;
  assert.equal(
    (await send({ action: "deploy", version: 1, repository: "unapproved" }))
      .status,
    400,
  );
  assert.equal((await send({ action: "deploy", version: 5 })).status, 400);
  assert.equal((await send({ action: "exec" })).status, 400);
  const data = await send({ action: "view" });
  assert.equal(data.status, 200, data.error);
  assert.equal(data.project, "Live demo");
  console.log(
    "HMAC, expiry, replay, startup, auth, sample restrictions and scoped API view passed",
  );
  await send({ action: "logout" });
  assert.equal((await send({ action: "view" })).status, 401);
  console.log("Session revocation passed");
}
if (require.main === module)
  checks().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = {
  send,
  login: async () => {
    token = (await send({ action: "login", key: read("operator") })).session;
    assert(token);
  },
};
