import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import request from "supertest";
import { randomUUID } from "node:crypto";
async function run() {
  const data = {
    email: randomUUID() + "@example.com",
    name: "Smoke",
    password: randomUUID(),
  };
  const agent = request.agent(app);
  try {
    await agent
      .post("/api/register")
      .set("Origin", origin)
      .send(data)
      .expect(201);
    await agent.post("/api/login").set("Origin", origin).send(data).expect(200);
    const r = await agent
      .post("/api/projects")
      .set("Origin", origin)
      .send({
        repositoryUrl: "https://github.com/octocat/Hello-World",
        name: "Smoke",
        branch: "master",
        framework: "Other",
        importGithub: true,
      });
    console.log(
      r.status,
      r.body.repositoryName,
      r.body.visibility,
      r.body.defaultBranch,
      r.body.error,
    );
    if (r.status !== 201 || r.body.visibility !== "public")
      process.exitCode = 1;
  } finally {
    await db.user.deleteMany({ where: { email: data.email } });
    await db.$disconnect();
  }
}
run();
