const {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} = require("node:fs");
const { randomBytes } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const dir = ".local/live/";
process.umask(0o077);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const random = () => randomBytes(32).toString("hex");
for (const name of ["operator", "signing", "account"]) {
  if (!existsSync(dir + name))
    writeFileSync(dir + name, random(), { flag: "wx", mode: 0o600 });
}
// A revision is eligible only if the entire tree matches the reviewed two-file sample.
const pins = {};
for (let v = 1; v <= 4; v++) {
  const sha = readFileSync(".local/version-" + v + ".sha", "utf8").trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Error("Bad sample pin");
  const git = (...args) =>
    execFileSync("git", ["-C", ".local/demo", ...args], { encoding: "utf8" });
  if (
    git("ls-tree", sha).replaceAll(/[a-f0-9]{40}/g, "hash") !==
    "100644 blob hash\tDockerfile\n100644 blob hash\tserver.cjs\n"
  )
    throw Error("Unexpected fixture files or modes");
  for (const file of ["Dockerfile", "server.cjs"]) {
    const source = readFileSync("demo/" + file, "utf8").replace(
      "const version='Version 1'",
      "const version='Version " + v + "'",
    );
    if (git("show", sha + ":" + file) !== source)
      throw Error("Sample revision no longer matches reviewed files");
  }
  pins[v] = sha;
}
writeFileSync(dir + "pins.json", JSON.stringify(pins), { mode: 0o600 });
console.log(
  "Verified four local sample commits. Private files stored in .local/live.",
);
