import "../src/config";
import { PrismaClient } from "@prisma/client";
import { hash } from "../src/auth";
const db = new PrismaClient();
async function seed() {
  const password = process.env.SEED_PASSWORD;
  if (
    process.env.NODE_ENV === "production" ||
    !password ||
    password.length < 10 ||
    password.length > 128 ||
    !["localhost", "127.0.0.1"].includes(
      new URL(process.env.DATABASE_URL!).hostname,
    )
  )
    throw Error("Set a local development SEED_PASSWORD (10–128 characters).");
  const email = "sample@example.invalid";
  await db.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      name: "Sample Developer",
      passwordHash: await hash(password),
      projects: {
        create: {
          name: "sample-site",
          description: "Synthetic development project",
          repositoryUrl: "https://github.com/example/sample-site",
          repositoryName: "sample-site",
          repositoryOwner: "example",
          branch: "main",
          framework: "Next.js",
        },
      },
    },
  });
}
seed().finally(() => db.$disconnect());
