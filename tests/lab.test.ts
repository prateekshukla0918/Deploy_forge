import { expect, it } from "vitest";
import { stats, interruption, alertDelay } from "../apps/api/src/lab-stats";
const s = (at: number, status = 200, ms = 5) => ({
  at,
  ms,
  status,
  release: "demo",
  phase: "Fault",
});
it("measures failures and only complete interruptions", () => {
  expect(stats([]).availability).toBeNull();
  expect(stats([s(0), s(400, 503, 80), s(800), s(1200)])).toMatchObject({
    total: 4,
    ok: 3,
    failed: 1,
    p95: 80,
    availability: 75,
    cpu: null,
    memory: null,
  });
  expect(interruption([s(0, 503), s(400), s(800, 503), s(1200)])).toBe(800);
  expect(interruption([s(0, 503), s(8000)])).toBeNull();
  expect(interruption([s(0), s(400, 503)])).toBeNull();
});
it("times the relevant alert after injection only", () => {
  const alerts = [
    { createdAt: new Date(10), metric: "rollback" },
    { createdAt: new Date(25), metric: "errors" },
    { createdAt: new Date(60), metric: "rollback" },
  ];
  expect(alertDelay("unhealthy", new Date(20), alerts)).toBe(40);
  expect(alertDelay("cpu", new Date(20), alerts)).toBeNull();
});
