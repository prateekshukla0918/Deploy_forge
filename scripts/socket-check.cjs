const net = require("node:net");
const os = require("node:os");
const client = net.connect(os.homedir() + "/.colima/deployforge/docker.sock");
client.once("connect", () => {
  client.destroy();
  console.error("Deployment socket accessible");
  process.exitCode = 1;
});
client.once("error", ({ code }) => {
  if (!["EPERM", "EACCES"].includes(code)) {
    console.error("Inconclusive socket check", code);
    process.exitCode = 1;
  } else console.log("Deployment socket denied", code);
});
