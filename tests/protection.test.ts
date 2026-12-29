import { expect, it } from "vitest";
import { open, seal, latest, trusted } from "../apps/api/src/engine";
import { redact } from "../apps/api/src/runtime";
import { randomUUID } from "node:crypto";
it("authenticates encrypted configuration and masks secrets before retention", () => {
  const secret = randomUUID();
  const value = seal({ TOKEN: secret }, "project");
  expect(open(value, "project")).toEqual({ TOKEN: secret });
  expect(() => open(value, "other")).toThrow();
  expect(redact("output " + secret + " token=xyz", [secret])).toBe(
    "output [redacted] token=[redacted]",
  );
});
it("rejects local paths and unchecked Git refs", async () => {
  expect(() => trusted("file:///etc", "main")).toThrow();
  await expect(
    latest("https://github.com/deployforge-local/demo", "../main"),
  ).rejects.toThrow();
});
