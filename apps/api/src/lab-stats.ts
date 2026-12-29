import type { LabSample, LabStats } from "@deployforge/shared";
export const success = (s: LabSample) =>
  s.status >= 200 && s.status < 300 && !!s.release;
export function stats(samples: LabSample[]): LabStats {
  const total = samples.length,
    ok = samples.filter(success).length;
  const lat = samples.map((s) => s.ms).sort((a, b) => a - b);
  const peak = (key: "cpu" | "memory") => {
    const values = samples.flatMap((s) => (s[key] == null ? [] : [s[key]]));
    return values.length ? Math.max(...values) : null;
  };
  return {
    total,
    ok,
    failed: total - ok,
    availability: total ? (100 * ok) / total : null,
    mean: total ? lat.reduce((a, b) => a + b, 0) / total : null,
    p95: lat[Math.ceil(total * 0.95) - 1] ?? null,
    cpu: peak("cpu"),
    memory: peak("memory"),
    duration: total
      ? samples[total - 1].at - samples[0].at + samples[total - 1].ms
      : 0,
  };
}
export function interruption(samples: LabSample[]) {
  let down: number | null = null,
    ms = 0;
  let previous: number | undefined;
  for (const s of samples) {
    // Do not bridge an unobserved period such as a worker interruption.
    if (previous !== undefined && s.at - previous > 2000) return null;
    previous = s.at + s.ms;
    if (!success(s)) down ??= s.at + s.ms;
    else if (down !== null) {
      ms += s.at + s.ms - down;
      down = null;
    }
  }
  return down !== null || !samples.length ? null : ms;
}

// A preceding experiment can still be inside the alert evaluator's lookback window.
export function alertDelay(
  kind: string,
  since: Date | null,
  alerts: { metric: string; createdAt: Date }[],
) {
  if (!since) return null;
  const metric = (
    {
      cpu: "cpu",
      memory: "memory",
      latency: "latency",
      unhealthy: "rollback",
      deployment: "failed",
    } as Record<string, string>
  )[kind];
  const a = alerts.find(
    (row) =>
      row.createdAt >= since &&
      (metric
        ? row.metric === metric
        : ["errors", "unavailable"].includes(row.metric)),
  );
  return a ? +a.createdAt - +since : null;
}
