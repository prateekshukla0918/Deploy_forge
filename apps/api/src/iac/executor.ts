import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import {
  chmod,
  readFile,
  writeFile,
  mkdir,
  lstat,
  mkdtemp,
  rm,
  unlink,
} from "node:fs/promises";
import type { Stack, StackRun } from "@prisma/client";
import { db } from "../runtime";
import { Failure } from "../github";
import { configuration, generate, graph } from "./templates";
import { approved, awsEnabled, change, current, root } from "./policy";
import {
  changes,
  observedDrift,
  snapshot,
  verifyState,
  verifyLocal,
  type TerraformJSON,
} from "./plan";
const exec = promisify(execFile);
const lock = [
  "-lock=true",
  "-lock-timeout=15s",
  "-input=false",
  "-no-color",
  "-parallelism=2",
];
async function privateDir(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const s = await lstat(dir);
  if (!s.isDirectory() || s.uid !== process.getuid?.())
    throw new Failure(409, "Unsafe workspace directory.");
  await chmod(dir, 0o700);
}
async function regular(file: string) {
  const st = await lstat(file).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!st) return false;
  if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.())
    throw new Failure(409, "Unsafe Terraform artifact.");
  return true;
}
function environment(stack: Stack, config: string, aws: boolean) {
  const env: NodeJS.ProcessEnv = {
    PATH: "/usr/bin:/bin:/opt/homebrew/bin",
    HOME: homedir(),
    CHECKPOINT_DISABLE: "1",
    TF_IN_AUTOMATION: "1",
    TF_INPUT: "0",
    TF_CLI_CONFIG_FILE: config,
    GOMAXPROCS: "2",
    AWS_EC2_METADATA_DISABLED: "true",
    DOCKER_HOST: "unix://" + homedir() + "/.colima/deployforge/docker.sock",
  };
  if (aws) {
    if (!awsEnabled(stack))
      throw new Failure(
        403,
        "AWS execution is not configured for this project.",
      );
    const keys = process.env.AWS_PROFILE
      ? ["AWS_PROFILE"]
      : ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"];
    for (const k of keys) env[k] = process.env[k];
    env.TF_VAR_approved_account = process.env.DF_AWS_ACCOUNT;
  }
  return env;
}
function diagnostic(stderr: string) {
  const reasons = [
    /Invalid variable name/i,
    /Invalid value for variable/i,
    /Unsupported argument/i,
    /Missing required argument/i,
    /Invalid reference/i,
    /Invalid provider configuration/i,
    /Inconsistent dependency lock file/i,
    /Saved plan is stale/i,
    /Failed to install provider/i,
    /Failed to query available provider packages/i,
    /Cannot connect to the Docker daemon/i,
    /Error acquiring the state lock/i,
    /Error building image/i,
    /error creating container/i,
    /No valid credential sources/i,
    /account ID not allowed/i,
    /Invalid function argument/i,
    /unexpected attribute/i,
    /Invalid resource type/i,
  ];
  return (
    reasons.find((r) => r.test(stderr))?.source ??
    "Command rejected or timed out. Check the provider, configuration and local service availability."
  );
}
export async function execute(run: StackRun, stack: Stack) {
  const op = run.operation,
    aws = stack.provider === "aws",
    id = stack.id;
  const c = configuration.parse(stack.config);
  if (
    c.provider !== stack.provider ||
    stack.revision !== run.revision ||
    !stack.busy
  )
    throw new Failure(409, "Stale operation.");
  const files = generate(c, id, stack.projectId);
  const base = join(root, "stacks"),
    dir = join(base, id);
  for (const path of [root, base, dir]) await privateDir(path);
  const cwd = await mkdtemp(join(dir, "work-"));
  const state = join(dir, "terraform.tfstate"),
    saved = join(dir, "review.tfplan");
  const cfg = join(cwd, "offline.tfrc");
  const log = async (line: string) => {
    await db.stackRun.update({
      where: { id: run.id },
      data: { logs: { push: new Date().toISOString() + "  " + line } },
    });
  };
  const tf = async (args: string[], useAWS = false) => {
    const label =
      args[0] +
      (args.includes("-destroy")
        ? " -destroy"
        : args.includes("-refresh-only")
          ? " -refresh-only"
          : "");
    await log("terraform " + label);
    const env = environment(stack, cfg, useAWS);
    try {
      const result = await exec(join(root, "bin/terraform"), args, {
        cwd,
        env,
        timeout: aws ? 300000 : 90000,
        killSignal: "SIGKILL",
        maxBuffer: 12 * 1024 * 1024,
      });
      return result.stdout;
    } catch (e) {
      const err = e as {
        stderr?: string;
        stdout?: string;
        code?: number | string;
      };
      throw new Failure(
        409,
        "terraform " +
          label +
          " failed. " +
          diagnostic((err.stderr ?? "") + " " + (err.stdout ?? "")),
      );
    }
  };
  const show = async (file: string) =>
    JSON.parse(await tf(["show", "-json", file])) as TerraformJSON;
  const readState = async () =>
    snapshot(stack, (await regular(state)) ? await show(state) : {});
  const hash = async () =>
    createHash("sha256")
      .update(JSON.stringify(files))
      .update(await readFile(saved))
      .digest("hex");
  let keep = false,
    mutating = false;
  try {
    await writeFile(
      cfg,
      "provider_installation {\n filesystem_mirror {\n path = " +
        JSON.stringify(join(root, "cache")) +
        "\n }\n}\n",
    );
    const locks = await readFile(
      resolve(root, "../../terraform/.terraform.lock.hcl"),
      "utf8",
    );
    const block = locks
      .split("\n\n")
      .find((s) =>
        s.startsWith(
          'provider "registry.terraform.io/' +
            (aws ? "hashicorp/aws" : "kreuzwerker/docker") +
            '"',
        ),
      );
    if (!block) throw new Failure(409, "Provider lock unavailable.");
    await writeFile(join(cwd, ".terraform.lock.hcl"), block + "\n");
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(cwd, name)), { recursive: true });
      await writeFile(join(cwd, name), content, { mode: 0o600, flag: "wx" });
    }
    await tf(["fmt", "-no-color"]);
    await tf([
      "init",
      "-input=false",
      "-no-color",
      "-lockfile=readonly",
      "-backend-config=path=" + state,
    ]);
    await tf(["validate", "-no-color"]);
    await log(
      aws
        ? "AWS configuration valid. No resources created."
        : "Docker configuration valid.",
    );
    if (op === "validate") return { status: "DRAFT" };
    const prior = await readState();
    verifyState(stack, prior.recorded);
    if (!aws) await verifyLocal(stack, prior.recorded, false);
    if (change(op)) {
      const plan = current(
        stack,
        await db.stackRun.findFirst({
          where: { id: run.planId!, stackId: id },
        }),
        op,
      );
      if (
        !(await approved(stack, plan)) ||
        !(await regular(saved)) ||
        plan.digest !== (await hash())
      )
        throw new Failure(
          409,
          "Plan approval or integrity check failed. Generate a new plan.",
        );
      const parsed = await show(saved);
      changes(stack, parsed.resource_changes);
      mutating = true;
      await tf(["apply", ...lock, saved], aws);
      const result = await readState();
      if (op === "destroy" && result.recorded.length)
        throw new Failure(
          409,
          "Teardown incomplete. Review the remaining state.",
        );
      if (op === "apply" && result.recorded.length !== graph(c).length)
        throw new Failure(409, "Incomplete state after apply.");
      if (!aws) {
        await verifyLocal(stack, result.recorded, true);
        if (op === "destroy") {
          // Native destroy cannot consume a plan file. Run the idempotency check only after the reviewed teardown removed everything.
          await tf(["destroy", ...lock, "-auto-approve", "-refresh=false"]);
          await verifyLocal(stack, [], true);
        }
      }
      await log(
        op === "destroy"
          ? "Verified empty managed state."
          : "Recorded " + result.recorded.length + " managed resources.",
      );
      return {
        ...result,
        status: op === "destroy" ? "DESTROYED" : "PROVISIONED",
      };
    }
    if (!["plan", "destroy-plan", "refresh"].includes(op))
      throw new Failure(400, "Unsupported operation.");
    if (await regular(saved)) await unlink(saved);
    const flags =
      op === "refresh"
        ? ["-refresh-only"]
        : op === "destroy-plan"
          ? ["-destroy"]
          : [];
    await tf(["plan", ...flags, ...lock, "-out=" + saved], aws);
    await chmod(saved, 0o600);
    const json = await show(saved);
    const summary = changes(stack, json.resource_changes),
      drift = observedDrift(stack, json.resource_drift);
    if (op === "destroy-plan" && summary.some((c) => c.action !== "destroy"))
      throw new Failure(409, "Unexpected destroy plan.");
    if (aws)
      await log(
        "AWS account restriction verified for " +
          (c.provider === "aws" ? c.region : "") +
          ".",
      );
    await log(
      summary.length + " planned changes · " + drift.length + " drift records.",
    );
    const digest = await hash();
    await db.stackRun.update({
      where: { id: run.id },
      data: { summary, drift, digest },
    });
    keep = op !== "refresh";
    return {
      status: keep
        ? "PLAN_READY"
        : drift.length
          ? "DRIFTED"
          : prior.recorded.length
            ? "PROVISIONED"
            : "DRAFT",
      readyPlan: keep ? run.id : null,
    };
  } catch (err) {
    if (mutating) {
      const actual = await readState().catch(() => null);
      if (actual) await db.stack.update({ where: { id }, data: actual });
    }
    throw err;
  } finally {
    if (!keep && (await regular(saved))) await unlink(saved);
    await rm(cwd, { recursive: true, force: true });
  }
}
