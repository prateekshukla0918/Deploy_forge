import { resolve, join } from "node:path";
import type { Stack, StackRun } from "@prisma/client";
import { configuration } from "./templates";
import { Failure } from "../github";
import { readFile, stat } from "node:fs/promises";

export const root = resolve(__dirname, "../../../../.local/terraform");
export const expires = 15 * 60 * 1000;
export function awsEnabled(stack: Stack) {
  const c = configuration.parse(stack.config);
  return (
    c.provider === "aws" &&
    process.env.DF_AWS_REGION === c.region &&
    process.env.DF_AWS_PROJECT === stack.projectId &&
    /^\d{12}$/.test(process.env.DF_AWS_ACCOUNT ?? "") &&
    Boolean(
      process.env.AWS_PROFILE ||
      (process.env.AWS_ACCESS_KEY_ID &&
        process.env.AWS_SECRET_ACCESS_KEY &&
        process.env.AWS_SESSION_TOKEN),
    )
  );
}
export const change = (op: string) => op === "apply" || op === "destroy";
export function current(
  stack: Stack,
  plan: StackRun | null,
  operation?: string,
) {
  if (
    !plan ||
    !plan.digest ||
    plan.stackId !== stack.id ||
    plan.id !== stack.readyPlan ||
    plan.revision !== stack.revision ||
    plan.status !== "SUCCEEDED" ||
    !plan.endedAt ||
    Date.now() - +plan.endedAt >= expires ||
    !["plan", "destroy-plan"].includes(plan.operation) ||
    (operation &&
      (!plan.reviewedAt ||
        plan.operation !== (operation === "destroy" ? "destroy-plan" : "plan")))
  )
    throw new Failure(409, "Review a fresh plan for this revision and action.");
  return plan;
}
export async function approved(stack: Stack, plan: StackRun) {
  if (stack.provider === "local") return true;
  if (!awsEnabled(stack)) return false;
  try {
    const path = join(root, "approvals", plan.id + ".json");
    if ((await stat(path)).mode & 0o077) return false;
    const a = JSON.parse(await readFile(path, "utf8"));
    return (
      a.stack === stack.id &&
      a.account === process.env.DF_AWS_ACCOUNT &&
      a.plan === plan.id &&
      a.operation === plan.operation &&
      a.costReviewed === true &&
      typeof a.estimate === "string" &&
      !!a.estimate.trim()
    );
  } catch {
    return false;
  }
}
