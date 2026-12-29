import { it, expect, vi, afterEach, afterAll } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app, db } from "../apps/api/src/app";
import { origin } from "../apps/api/src/config";
import { digest } from "../apps/api/src/auth";
import { PrismaClient } from "@prisma/client";
const client = request(app);
const user = {
  email: randomUUID() + "@example.com",
  name: "Test",
  password: randomUUID(),
};
const other = { ...user, email: randomUUID() + "@example.com" };
const input = {
  repositoryUrl: "https://github.com/vercel/next.js",
  name: "Demo",
  branch: "main",
  framework: "React",
};
const post = (path: string, data: object, cookie = "") =>
  client
    .post("/api/" + path)
    .set("Origin", origin)
    .set("Cookie", cookie)
    .send(data);
let cookie = "",
  second = "",
  id = "";
async function login(data: typeof user) {
  const response = await post("login", data).expect(200);
  expect(response.headers["set-cookie"][0]).toMatch(/HttpOnly.*SameSite=Lax/);
  return response.headers["set-cookie"][0].split(";")[0];
}
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await db.user.deleteMany({
    where: { email: { in: [user.email, other.email] } },
  });
  await db.$disconnect();
});
it("checks database readiness and blocks unauthenticated access and foreign origins", async () => {
  await client.get("/ready").expect(200);
  await client.get("/api/projects").expect(401);
  await client
    .post("/api/register")
    .set("Origin", "https://other.example")
    .send(user)
    .expect(403);
});
it("registers with password hashing and rejects duplicates and invalid login", async () => {
  const response = await post("register", user).expect(201);
  expect(response.body).not.toHaveProperty("passwordHash");
  expect(
    (await db.user.findUniqueOrThrow({ where: { email: user.email } }))
      .passwordHash,
  ).not.toContain(user.password);
  await post("register", user).expect(409);
  await post("login", { ...user, password: randomUUID() }).expect(401);
});
it("logs in, returns the current account and starts empty", async () => {
  cookie = await login(user);
  expect((await client.get("/api/me").set("Cookie", cookie)).body.email).toBe(
    user.email,
  );
  await client.get("/api/projects").set("Cookie", cookie).expect(200, []);
});
it("validates, creates and persists projects across database clients", async () => {
  await post("projects", { ...input, ownerId: randomUUID() }, cookie).expect(
    400,
  );
  await post("projects", { ...input, branch: "bad branch" }, cookie).expect(
    400,
  );
  const result = await post("projects", input, cookie).expect(201);
  id = result.body.id;
  expect(result.body.status).toBe("NOT_DEPLOYED");
  const fresh = new PrismaClient();
  try {
    expect(await fresh.project.findUnique({ where: { id } })).toMatchObject(
      input,
    );
  } finally {
    await fresh.$disconnect();
  }
});
it("denies another user list visibility, read, edit and delete", async () => {
  await post("register", other).expect(201);
  second = await login(other);
  await client.get("/api/projects").set("Cookie", second).expect(200, []);
  const path = "/api/projects/" + id;
  await client.get(path).set("Cookie", second).expect(404);
  await client
    .put(path)
    .set("Cookie", second)
    .set("Origin", origin)
    .send({ ...input, name: "Changed" })
    .expect(404);
  await client
    .delete(path)
    .set("Cookie", second)
    .set("Origin", origin)
    .expect(404);
});
it("reads updates and deletes owned projects", async () => {
  const path = "/api/projects/" + id;
  expect((await client.get(path).set("Cookie", cookie)).body).toMatchObject(
    input,
  );
  const updated = await client
    .put(path)
    .set("Cookie", cookie)
    .set("Origin", origin)
    .send({ ...input, name: "Edited" })
    .expect(200);
  expect(updated.body.name).toBe("Edited");
  await client
    .delete(path)
    .set("Cookie", cookie)
    .set("Origin", origin)
    .expect(204);
  await client.get(path).set("Cookie", cookie).expect(404);
});
const metadata = {
  name: "next.js",
  owner: { login: "vercel" },
  description: "Demo",
  private: false,
  language: "TypeScript",
  visibility: "public",
  default_branch: "canary",
  updated_at: "2025-01-01T00:00:00Z",
};
it("previews and imports GitHub metadata via the fixed API host", async () => {
  const mock = vi.fn(async () => Response.json(metadata));
  vi.stubGlobal("fetch", mock);
  await post(
    "github",
    { repositoryUrl: input.repositoryUrl + ".git" },
    cookie,
  ).expect(200);
  expect(mock).toHaveBeenCalledWith(
    "https://api.github.com/repos/vercel/next.js",
    expect.anything(),
  );
  const result = await post(
    "projects",
    { ...input, importGithub: true },
    cookie,
  ).expect(201);
  expect(result.body).toMatchObject({
    language: "TypeScript",
    visibility: "public",
    defaultBranch: "canary",
    repositoryOwner: "vercel",
  });
});
it("handles invalid, missing, private, limited and unreachable GitHub repositories", async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ ...metadata, private: true }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockRejectedValueOnce(Error("network"));
  vi.stubGlobal("fetch", mock);
  await post(
    "github",
    { repositoryUrl: "https://example.com/a/b" },
    cookie,
  ).expect(400);
  expect(mock).not.toHaveBeenCalled();
  for (const status of [404, 404, 429, 429, 502])
    await post("github", input, cookie).expect(status);
});
it("rejects expired and revoked sessions", async () => {
  await db.session.update({
    where: { digest: digest(second.split("=")[1]) },
    data: { expiresAt: new Date(0) },
  });
  await client.get("/api/me").set("Cookie", second).expect(401);
  await post("logout", {}, cookie).expect(204);
  await client.get("/api/me").set("Cookie", cookie).expect(401);
});
it("rate limits authentication", async () => {
  let status = 0;
  for (let i = 0; i < 31; i++) status = (await post("login", {})).status;
  expect(status).toBe(429);
});
