import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  configuration,
  defaults,
  generate,
  graph,
} from "../apps/api/src/iac/templates";
import { current, expires } from "../apps/api/src/iac/policy";
import type { Stack, StackRun } from "@prisma/client";
import { changes, observedDrift } from "../apps/api/src/iac/plan";
const id = randomUUID(),
  project = randomUUID();
it("maps the architecture to all managed blocks and pins providers", () => {
  for (const c of Object.values(defaults)) {
    const files = generate(c, id, project);
    const resources = graph(c);
    expect(files["main.tf"].match(/resource "/g)).toHaveLength(
      resources.length,
    );
    for (const n of resources) {
      const block = files["main.tf"]
        .split('resource "' + n.address.replace(".", '" "') + '"')[1]
        .split('resource "')[0];
      for (const input of n.depends) expect(block).toContain(input);
    }
    expect(files["providers.tf"]).toContain('version = "');
    expect(JSON.stringify(files)).not.toMatch(
      /secret_key|access_key|session_token|localhost:2375/i,
    );
  }
  const aws = generate(defaults.aws, id, project);
  expect(aws["providers.tf"]).toContain("allowed_account_ids");
  expect(aws["main.tf"]).toContain('http_tokens = "required"');
  expect(aws["main.tf"]).toContain("ingress.value}/32");
  expect(aws["main.tf"]).not.toMatch(
    /from_port\s*=\s*22|aws_nat_gateway|aws_lb/,
  );
});
it("rejects noncanonical, public, overlapping boundary, injection and privileged settings", () => {
  for (const value of [
    { name: "bad$\u007bsecret}" },
    { port: 22 },
    { port: 3389 },
    { vpc: "11.0.0.0/16" },
    { subnet: "10.42.1.3/24" },
    { subnet: "10.42.0.0/16" },
    { subnet: "10.42.2.0/30" },
    { subnet: "10.43.0.0/22" },
    { inbound: "0.0.0.0/0" },
    { inbound: "169.254.169.254" },
    { region: "test" },
    { instance: "p4d.24xlarge" },
    { storage: 999 },
    { provider: "shell" },
  ])
    expect(configuration.safeParse({ ...defaults.aws, ...value }).success).toBe(
      false,
    );
  expect(
    configuration.safeParse({ ...defaults.aws, inbound: "192.0.2.23" }).success,
  ).toBe(true);
  for (const value of [
    { memory: 1024 },
    { cpu: 2 },
    { host: "tcp://example" },
    { image: "other" },
    { command: "custom" },
  ])
    expect(
      configuration.safeParse({ ...defaults.local, ...value }).success,
    ).toBe(false);
});
it("binds plan to the reviewed stack, revision, operation and time", () => {
  const p = {
    id: randomUUID(),
    stackId: id,
    operation: "plan",
    status: "SUCCEEDED",
    digest: "test",
    revision: 3,
    endedAt: new Date(),
    reviewedAt: new Date(),
  } as StackRun;
  const s = { id, revision: 3, readyPlan: p.id } as Stack;
  expect(current(s, p, "apply")).toBe(p);
  for (const patch of [
    { reviewedAt: null },
    { revision: 2 },
    { stackId: randomUUID() },
    { endedAt: new Date(Date.now() - expires) },
    { id: randomUUID() },
    { digest: null },
  ])
    expect(() => current(s, { ...p, ...patch }, "apply")).toThrow();
  expect(() => current(s, p, "destroy")).toThrow();
});
it("classifies replacements and ignores Docker empty collection differences", () => {
  const s: Stack = {
    id,
    provider: "local",
    config: defaults.local,
    name: "edge-demo",
    projectId: project,
    status: "DRAFT",
    revision: 1,
    readyPlan: null,
    recorded: [],
    outputs: {},
    busy: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const before = { name: "df-iac-" + id, dns: null },
    after = { ...before, dns: [] };
  const r = {
    mode: "managed",
    address: "docker_container.demo",
    change: { actions: ["delete", "create"], before, after },
  };
  expect(changes(s, [r])[0].action).toBe("replace");
  expect(
    observedDrift(s, [{ ...r, change: { ...r.change, actions: ["update"] } }]),
  ).toEqual([]);
  expect(() =>
    changes(s, [{ ...r, address: "docker_container.unrelated" }]),
  ).toThrow();
});
