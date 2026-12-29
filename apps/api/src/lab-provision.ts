import { demo } from "./engine";
import { repository, Failure } from "./github";
import { labBuild, lockProject } from "./lab-fixture";
import { db, sleep } from "./runtime";
import { defaults } from "./alerts";
export async function prepareLab(email: string) {
  const user = await db.user.findUniqueOrThrow({
    where: { email: email.toLowerCase() },
  });
  const p =
    (await db.project.findFirst({
      where: { ownerId: user.id, labApprovedAt: { not: null } },
    })) ??
    (await db.project.create({
      data: {
        ...repository(demo),
        ownerId: user.id,
        name: "Beacon · Disposable lab",
        description: "Operator-approved local fault experiments only",
        framework: "Node",
        branch: "main",
        labApprovedAt: new Date(),
        rules: {
          create: defaults.map((r) => ({
            ...r,
            threshold:
              ({ cpu: 15, memory: 22, latency: 100 } as Record<string, number>)[
                r.metric
              ] ?? r.threshold,
            seconds: 1,
          })),
        },
      },
    }));
  for (const v of [1, 2] as const) {
    const d = await db.$transaction(async (tx) => {
      await lockProject(tx, p.id);
      if (
        await tx.deployment.count({
          where: { projectId: p.id, action: { not: null } },
        })
      )
        throw new Failure(409, "Wait for pending operations.");
      return labBuild(tx, p, v);
    });
    const end = Date.now() + 90000;
    while (true) {
      const r = await db.deployment.findUniqueOrThrow({ where: { id: d.id } });
      if (r.phase === "STABLE") break;
      if (!r.action || Date.now() > end)
        throw new Error(
          r.failure ?? "Lab deployment timed out. Check the worker.",
        );
      await sleep(500);
    }
  }
  return p;
}
if (require.main === module) {
  const email = process.argv[2];
  if (!email)
    throw Error(
      "Use npm run lab:prepare -- <registered-email> to approve a new disposable demo or refresh its release pair.",
    );
  prepareLab(email)
    .then((p) => console.log("Lab ready", p.id))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
