import { expect, it } from "vitest";
import { calculate } from "../apps/api/src/measurements";
import { redact } from "../apps/api/src/runtime";
it("skips counter resets and scrape gaps, including the initial unknown baseline", () => {
  const data = calculate(
    [
      {
        metric: { __name__: "forge_http_total" },
        values: [
          [0, "90"],
          [5, "96"],
          [10, "2"],
          [15, "6"],
          [60, "30"],
        ],
      },
    ],
    300,
    60,
  );
  expect(data.summary).toMatchObject({
    seconds: 10,
    requests: 10,
    rps: 1,
    cpu: null,
    p95: null,
  });
});
it("does not invent request measurements from a single sample", () => {
  expect(
    calculate(
      [{ metric: { __name__: "forge_http_total" }, values: [[0, "7"]] }],
      300,
      60,
    ).summary.requests,
  ).toBeNull();
  expect(calculate([], 300, 60).current).toBeNull();
});
it("masks queries, cookies and configured secrets", () => {
  for (const line of [
    "Cookie: session=private",
    "Authorization: Basic private",
    "GET /test?name=private",
    "password=private",
  ])
    expect(redact(line, [])).not.toContain("private");
  expect(redact("secret string", ["string"])).not.toContain("string");
});
