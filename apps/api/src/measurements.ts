import type { Deployment } from "@prisma/client";
type Series = { metric: Record<string, string>; values: [number, string][] };
async function query(template: string, timeout = 5000): Promise<Series[]> {
  const response = await fetch(
    "http://127.0.0.1:59090/api/v1/query?" +
      new URLSearchParams({ query: template }),
    { signal: AbortSignal.timeout(timeout) },
  );
  if (!response.ok) throw Error("Prometheus unavailable");
  const payload = await response.json();
  if (payload.status !== "success") throw Error("Prometheus query failed");
  return payload.data.result;
}
export async function inventorySamples(project: string) {
  // A range selector preserves scrape times. The collector heartbeat has no project label.
  const data = await query(
    `{__name__=~"forge_cpu|forge_memory|forge_collected_seconds",project=~"${project}|"}[15s]`,
    1100,
  );
  const heartbeat = data
    .find((row) => row.metric.__name__ === "forge_collected_seconds")
    ?.values.at(-1);
  if (!heartbeat || !(Number(heartbeat[1]) > Date.now() / 1000 - 15)) return [];
  return data.filter(
    (row) =>
      row.metric.project === project && row.values.at(-1)?.[0] === heartbeat[0],
  );
}
export async function available() {
  const result = await query("forge_collected_seconds[20s]");
  return Number(result[0]?.values.at(-1)?.[1]) > Date.now() / 1000 - 15;
}
type Point = Record<string, number>;
const average = (values: number[]) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
function summarize(points: Point[]) {
  const values = (key: string) =>
    points.map((p) => p[key]).filter(Number.isFinite);
  const sum = (key: string) => values(key).reduce((a, b) => a + b, 0);
  const seconds = sum("elapsed"),
    count = sum("http_total");
  const bins = Array.from(
    new Set(
      points.flatMap((p) => Object.keys(p).filter((k) => k.startsWith("le_"))),
    ),
  )
    .map((k) => Number(k.slice(3)))
    .sort((a, b) => a - b);
  const percentile = (fraction: number) => {
    if (!count) return null;
    const edge = bins.find(
      (edge) => sum("le_" + edge) >= Math.ceil(count * fraction),
    );
    return edge != null && Number.isFinite(edge) ? edge : null;
  };
  return {
    samples: values("cpu").length,
    memorySamples: values("memory").length,
    seconds,
    cpu: average(values("cpu")),
    memory: average(values("memory")),
    requests: seconds ? count : null,
    rps: seconds ? count / seconds : null,
    success: seconds ? sum("ok_total") : null,
    client: seconds ? sum("4xx_total") : null,
    server: seconds ? sum("5xx_total") : null,
    gateway: seconds ? sum("gateway_errors_total") : null,
    upstream: seconds ? sum("upstream_errors_total") : null,
    errors: count
      ? ((sum("4xx_total") + sum("5xx_total")) * 100) / count
      : null,
    latency: count ? sum("ms_total") / count : null,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
  };
}
export function calculate(series: Series[], range: number, now: number) {
  const raw = new Map<number, Point>();
  for (const { metric, values } of series) {
    const key = metric.le
      ? "le_" + (metric.le === "+Inf" ? "Infinity" : Number(metric.le))
      : metric.__name__.slice(6);
    for (const [time, value] of values) {
      if (!Number.isFinite(+value)) continue;
      const p = raw.get(time) ?? { time };
      p[key] = +value;
      raw.set(time, p);
    }
  }
  const rows = [...raw.values()].sort((a, b) => a.time - b.time);
  const groups = new Map<number, Point[]>();
  const points = rows.map((row, i) => {
    const prev = rows[i - 1],
      p: Point = { time: row.time };
    const valid =
      prev && row.time - prev.time <= 12 && row.http_total >= prev.http_total;
    if (valid) p.elapsed = row.time - prev.time;
    for (const [k, v] of Object.entries(row)) {
      if (k.endsWith("_total") || k.startsWith("le_")) {
        if (valid && v >= prev[k]) p[k] = v - prev[k];
      } else p[k] = v;
    }
    const bucket = Math.floor((now - row.time) / Math.max(5, range / 120));
    const list = groups.get(bucket) ?? [];
    list.push(p);
    groups.set(bucket, list);
    return p;
  });
  const last = rows.at(-1);
  const summary = {
    ...summarize(points),
    from: rows[0]?.time ?? null,
    to: last?.time ?? null,
  };
  const seriesPoints = [...groups.values()].map((g) => {
    const { cpu, memory, rps, latency, errors } = summarize(g);
    return { time: g.at(-1)!.time, cpu, memory, rps, latency, errors };
  });
  return {
    summary,
    points: seriesPoints,
    current:
      last && now - last.time < 15
        ? {
            cpu: last.cpu,
            memory: last.memory,
            limit: last.limit,
            running: last.running,
            uptime: last.uptime,
            restarts: last.restarts,
            rx: last.rx_total,
            tx: last.tx_total,
          }
        : null,
  };
}
export async function measurements(d: Deployment, range: number) {
  const data = await query(
    '{__name__=~"forge_(cpu|memory|limit|running|restarts|uptime|http_total|ok_total|4xx_total|5xx_total|ms_total|latency_bucket|gateway_errors_total|upstream_errors_total|rx_total|tx_total)",project="' +
      d.projectId +
      '",release="' +
      d.id +
      '"}[' +
      range +
      "s]",
  );
  return calculate(data, range, Date.now() / 1000);
}
