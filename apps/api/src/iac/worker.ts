import { Queue, Worker } from "bullmq";
import { connection } from "../engine";
import { db } from "../runtime";
import { Failure } from "../github";
import { execute } from "./executor";

process.umask(0o077);
const channel = "deployforge-terraform";
const queue = new Queue(channel, { connection });
async function run(id: string) {
  const row = await db.stackRun.findUnique({
    where: { id },
    include: { stack: true },
  });
  if (!row || row.endedAt) return;
  let data: Awaited<ReturnType<typeof execute>> = { status: "FAILED" };
  let error = "";
  try {
    if (row.startedAt)
      throw new Failure(
        409,
        "Execution interrupted. Inspect state before replanning. No changes replayed.",
      );
    if (
      !(
        await db.stackRun.updateMany({
          where: { id, status: "QUEUED" },
          data: { startedAt: new Date(), status: "RUNNING" },
        })
      ).count
    )
      return;
    data = await execute(row, row.stack);
  } catch (e) {
    error =
      e instanceof Failure
        ? e.message
        : "Worker could not verify the workspace, state or provider.";
  }
  await db.$transaction([
    db.stackRun.update({
      where: { id },
      data: {
        endedAt: new Date(),
        status: error ? "FAILED" : "SUCCEEDED",
        logs: { push: error || "Finished · " + data.status },
      },
    }),
    db.stack.update({
      where: { id: row.stackId },
      data: { busy: false, readyPlan: null, ...data },
    }),
  ]);
}
const worker = new Worker(channel, (job) => run(job.id!), {
  connection,
  concurrency: 1,
  autorun: false,
  lockDuration: 30000,
  stalledInterval: 10000,
});
worker.on("error", () => console.error("Terraform worker reconnecting"));
queue.on("error", () => console.error("Terraform queue unavailable"));
let polling = false;
const timer = setInterval(async () => {
  if (polling) return;
  polling = true;
  try {
    const pending = await db.stackRun.findMany({
      where: { endedAt: null },
      orderBy: { createdAt: "asc" },
      take: 20,
      select: { id: true },
    });
    for (const { id } of pending)
      if (!(await queue.getJob(id)))
        await queue.add(
          "stack",
          { id },
          { jobId: id, removeOnComplete: true, removeOnFail: true },
        );
  } catch {
    console.error("Stack reconciliation deferred");
  } finally {
    polling = false;
  }
}, 1000);
queue
  .setGlobalConcurrency(1)
  .then(() => {
    console.log("Terraform worker ready");
    return worker.run();
  })
  .catch(() => (process.exitCode = 1));
for (const sig of ["SIGTERM", "SIGINT"])
  process.once(sig, async () => {
    clearInterval(timer);
    await worker.close();
    await queue.close();
    await db.$disconnect();
    process.exit();
  });
