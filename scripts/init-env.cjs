// Run only on a new checkout. Never overwrite an operator's existing keys.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const secret = () => randomBytes(32).toString("hex");
const database = secret();
const data = fs
  .readFileSync(".env.example", "utf8")
  .replaceAll("replace_with_random_hex", database)
  .replace("replace_with_64_hex_characters", secret())
  .replace(/^GRAFANA_PASSWORD=.*$/m, "GRAFANA_PASSWORD=" + secret())
  .replace("# WEBHOOK_SECRET=", "WEBHOOK_SECRET=" + secret())
  .replace("# LOCAL_DEMO=1", "LOCAL_DEMO=1")
  .replace(/^TRUSTED_REPOS=$/m, "TRUSTED_REPOS=deployforge-local/demo@main");
fs.writeFileSync(".env", data, { flag: "wx", mode: 0o600 });
