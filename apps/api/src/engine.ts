import "./config";
import { Queue } from "bullmq";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { Failure, repository } from "./github";
export const connection = { host: "127.0.0.1", port: 56379 };
export const queueName = "deployforge-v2";
let queue: Queue | undefined;
export function jobs() {
  if (!queue) {
    queue = new Queue(queueName, {
      connection: {
        ...connection,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
      },
    });
    queue.on("error", () => {});
  }
  return queue;
}
export async function enqueue(id: string, jobId: string) {
  await jobs().add(
    "deploy",
    { id },
    {
      jobId,
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}
export const settings = z
  .object({
    port: z.number().int().min(1).max(65535).default(8080),
    path: z
      .string()
      .regex(/^\/[a-zA-Z0-9_/-]{0,150}$/)
      .default("/health"),
    cpu: z.number().min(0.1).max(1).default(0.5),
    memory: z.number().int().min(64).max(512).default(128),
    build: z.number().int().min(10).max(600).default(180),
    grace: z.number().int().min(0).max(60).default(0),
    interval: z.number().int().min(1).max(60).default(3),
    timeout: z.number().int().min(100).max(10000).default(1200),
    successes: z.number().int().min(1).max(10).default(2),
    failures: z.number().int().min(2).max(10).default(3),
    stabilize: z.number().int().min(2).max(300).default(6),
    startup: z.number().int().min(3).max(120).default(30),
  })
  .strict();
export const sha = z
  .string()
  .regex(/^[a-f0-9]{40}$/, "Enter a full commit SHA.");
export const branch = z
  .string()
  .max(150)
  .regex(
    /^(?!.*(\.\.|\/\/|\/\.|\.lock$))[a-zA-Z0-9_][\w.\/-]*[\w-]$|^[a-zA-Z0-9_]$/,
    "Invalid Git branch.",
  );
export const input = z
  .object({
    branch,
    sha: sha.optional(),
    config: settings,
    env: z
      .record(
        z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/),
        z
          .string()
          .min(1)
          .max(2048)
          .regex(/^[^\r\n\0]+$/),
      )
      .refine((v) => Object.keys(v).length <= 32)
      .default({}),
  })
  .strict();
function key() {
  const k = process.env.DEPLOY_KEY;
  if (!k || !/^([\da-f]{64})$/i.test(k))
    throw new Failure(503, "Operator must configure DEPLOY_KEY.");
  return Buffer.from(k, "hex");
}
export function seal(env: Record<string, string>, id: string) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(id));
  return Buffer.concat([
    iv,
    c.update(JSON.stringify(env)),
    c.final(),
    c.getAuthTag(),
  ]).toString("base64");
}
export function open(data: string, id: string): Record<string, string> {
  const b = Buffer.from(data, "base64"),
    c = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  c.setAAD(Buffer.from(id));
  c.setAuthTag(b.subarray(-16));
  return JSON.parse(
    Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString(),
  );
}
export const demo = "https://github.com/deployforge-local/demo";
export const fixture = resolve(__dirname, "../../../.local/demo");
export function trusted(url: string, ref: string) {
  const r = repository(url);
  branch.parse(ref);
  const name = r.repositoryOwner + "/" + r.repositoryName;
  if (
    r.repositoryUrl !== url ||
    !process.env.TRUSTED_REPOS?.split(",").includes(name + "@" + ref)
  )
    throw new Failure(
      403,
      "This repository and branch need operator approval.",
    );
  if (url === demo && process.env.LOCAL_DEMO !== "1")
    throw new Failure(403, "Local demo disabled.");
  return name;
}
export async function latest(url: string, ref: string) {
  const name = trusted(url, ref);
  if (url === demo)
    return sha.parse((await readFile(fixture + ".sha", "utf8")).trim());
  try {
    const response = await fetch(
      "https://api.github.com/repos/" +
        name +
        "/branches/" +
        encodeURIComponent(ref),
      { redirect: "error", signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok)
      throw new Failure(
        response.status === 403 ? 429 : 422,
        "GitHub branch unavailable or rate limited.",
      );
    return sha.parse((await response.json()).commit.sha);
  } catch (e) {
    if (e instanceof Failure) throw e;
    throw new Failure(502, "Unable to resolve GitHub branch.");
  }
}
