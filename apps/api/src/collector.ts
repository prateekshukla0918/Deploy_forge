import { createServer } from "node:http";
import { read } from "./docker-read";
import type { Deployment } from "@prisma/client";
import { db, logger, docker } from "./runtime";
import { measurements, available } from "./measurements";
import { upgradeLogging } from "./gateway";
import { evaluate, type Observation, type Metric } from "./alerts";
type Stats = {
  cpu_stats: {
    cpu_usage: { total_usage: number };
    system_cpu_usage: number;
    online_cpus: number;
  };
  memory_stats: { usage: number; limit: number };
  networks?: Record<string, { rx_bytes: number; tx_bytes: number }>;
};
type Inspection = {
  Config: { Labels: Record<string, string> };
  State: { Running: boolean; StartedAt: string };
  RestartCount: number;
};
const buckets = [
  0,
  1,
  2,
  5,
  10,
  25,
  50,
  100,
  250,
  500,
  1000,
  2500,
  5000,
  10000,
  Infinity,
];
function counters() {
  return {
    total: 0,
    ok: 0,
    client: 0,
    server: 0,
    gateway: 0,
    upstream: 0,
    ms: 0,
    bins: buckets.map(() => 0),
    recent: [] as { at: number; status: number; ms: number }[],
    last: Date.now(),
  };
}
const traffic = new Map<string, ReturnType<typeof counters>>();
export const readings = new Map<
  string,
  { cpu?: number; memory: number; observed: number }
>();
const cpu = new Map<string, Stats["cpu_stats"]>();
let cursor = new Date().toISOString(),
  output = "",
  sampling = false,
  configured = false;
async function ingest(rows: Map<string, Deployment>) {
  if (!configured) {
    await upgradeLogging();
    configured = true;
  }
  const raw = await docker(
    "logs",
    "--since",
    cursor,
    "--timestamps",
    "--tail",
    "1000",
    "deployforge-nginx",
  );
  const lines = new Map<string, string[]>();
  for (const line of raw.split("\n")) {
    const idx = line.indexOf(" "),
      stamp = line.slice(0, idx);
    if (idx < 0 || !/^\d{4}-.*Z$/.test(stamp) || stamp <= cursor) continue;
    cursor = stamp;
    let item;
    try {
      item = JSON.parse(line.slice(idx + 1));
    } catch {
      continue;
    }
    const { release, status, seconds, upstream } = item;
    if (
      !traffic.has(release) ||
      !rows.has(release) ||
      !Number.isInteger(status) ||
      !Number.isFinite(seconds)
    )
      continue;
    const c = traffic.get(release)!,
      ms = Math.round(seconds * 1000);
    c.total++;
    c.ms += ms;
    c.last = Date.now();
    if (status >= 200 && status < 400) c.ok++;
    if (status >= 400 && status < 500) c.client++;
    if (status >= 500) {
      c.server++;
      if (upstream === "-") c.gateway++;
      else c.upstream++;
    }
    buckets.forEach((edge, i) => {
      if (ms <= edge) c.bins[i]++;
    });
    c.recent.push({ status, ms, at: Date.parse(stamp) });
    const key =
      release +
      "|" +
      (status >= 500 ? "error" : status >= 400 ? "warning" : "info");
    const batch = lines.get(key) ?? [];
    batch.push(
      stamp +
        " HTTP " +
        status +
        " · " +
        ms +
        " ms · " +
        (upstream === "-" ? "gateway" : "upstream"),
    );
    lines.set(key, batch);
  }
  for (const [key, linesForRelease] of lines) {
    const [id, level] = key.split("|");
    await logger(rows.get(id)!)("nginx", linesForRelease.join("\n"), level);
  }
}
async function resources(d: Deployment) {
  const id = d.container!;
  const info = await read<Inspection>(id, "json");
  if (info.Config.Labels["io.deployforge.id"] !== d.id)
    throw Error("Unmanaged container");
  const data: Record<string, number> = {
    running: Number(info.State.Running),
    restarts: info.RestartCount,
  };
  if (!info.State.Running) return data;
  data.uptime = (Date.now() - Date.parse(info.State.StartedAt)) / 1000;
  const stats = await read<Stats>(id, "stats?stream=false&one-shot=true");
  const now = stats.cpu_stats,
    old = cpu.get(d.id);
  cpu.set(d.id, now);
  if (
    old &&
    now.system_cpu_usage > old.system_cpu_usage &&
    now.cpu_usage.total_usage >= old.cpu_usage.total_usage
  )
    data.cpu =
      ((now.cpu_usage.total_usage - old.cpu_usage.total_usage) /
        (now.system_cpu_usage - old.system_cpu_usage)) *
      now.online_cpus *
      100;
  data.memory = stats.memory_stats.usage;
  data.limit = stats.memory_stats.limit;
  if (stats.networks) {
    const networks = Object.values(stats.networks);
    data.rx_total = networks.reduce((v, n) => v + n.rx_bytes, 0);
    data.tx_total = networks.reduce((v, n) => v + n.tx_bytes, 0);
  }
  return data;
}
async function collect() {
  if (sampling) return;
  sampling = true;
  try {
    const projects = await db.project.findMany({
      where: { deployments: { some: {} } },
      select: {
        id: true,
        deployments: { orderBy: { createdAt: "desc" }, take: 40 },
      },
    });
    const rows = new Map<string, Deployment>();
    for (const p of projects) {
      const active = await db.deployment.findFirst({
        where: { projectId: p.id, role: "ACTIVE" },
      });
      if (active && !p.deployments.some((d) => d.id === active.id))
        p.deployments.push(active);
      for (const d of p.deployments) {
        rows.set(d.id, d);
        if (d.role === "ACTIVE" && !traffic.has(d.id))
          traffic.set(d.id, counters());
      }
    }
    for (const [id, c] of traffic)
      if (
        !rows.has(id) ||
        (rows.get(id)?.role !== "ACTIVE" && Date.now() - c.last > 30000)
      ) {
        traffic.delete(id);
        cpu.delete(id);
        readings.delete(id);
      }
    let gateway = true;
    try {
      await ingest(rows);
      const check = await fetch("http://127.0.0.1:18080/", {
        redirect: "manual",
        signal: AbortSignal.timeout(1200),
      });
      await check.body?.cancel();
      gateway = check.status === 404;
    } catch {
      gateway = false;
      configured = false;
    }
    const lines = ["forge_gateway_up " + Number(gateway)];
    const emit = (k: string, labels: string, n: number) => {
      if (Number.isFinite(n))
        lines.push("forge_" + k + "{" + labels + "} " + n);
    };
    for (const p of projects) {
      const project = 'project="' + p.id + '"';
      const obs: Partial<Record<Metric, Observation>> = {};
      const events = await db.releaseEvent.findMany({
        where: {
          deployment: { projectId: p.id },
          kind: { in: ["Rejected", "Automatic rollback"] },
          time: { gte: new Date(Date.now() - 660000) },
        },
        orderBy: { time: "desc" },
        take: 100,
      });
      for (const [metric, kind] of [
        ["failed", "Rejected"],
        ["rollback", "Automatic rollback"],
      ] as const) {
        const e = events.find(
          (e) =>
            e.kind === kind &&
            p.deployments.some(
              (d) => d.id === e.deploymentId && d.stage === "FAILED",
            ),
        );
        const rule = await db.alertRule.findUnique({
          where: { projectId_metric: { projectId: p.id, metric } },
        });
        const triggered =
          e &&
          (!rule || e.time >= rule.updatedAt) &&
          Date.now() - +e.time < ((rule?.seconds ?? 2) + 30) * 1000;
        obs[metric] = {
          value: triggered ? 1 : 0,
          release: e?.deploymentId ?? p.deployments[0].id,
          eventId: e?.id,
        };
      }
      for (const stage of ["success", "failure"]) {
        const count = await db.deployment.count({
          where: {
            projectId: p.id,
            ...(stage === "success"
              ? { deployedAt: { not: null } }
              : { stage: "FAILED" }),
          },
        });
        emit("deployments", project + ',outcome="' + stage + '"', count);
      }
      emit(
        "rollbacks",
        project,
        await db.releaseEvent.count({
          where: {
            deployment: { projectId: p.id },
            kind: "Automatic rollback",
          },
        }),
      );
      for (const d of p.deployments) {
        const labels = project + ',release="' + d.id + '"';
        const send = (k: string, v: number) => emit(k, labels, v);
        if (d.buildStartedAt && d.builtAt)
          send("build_ms", +d.builtAt - +d.buildStartedAt);
        if (
          d.startedAt &&
          d.deployedAt &&
          d.originalImage &&
          d.rollback !== "SUCCEEDED"
        )
          send("deploy_ms", +d.deployedAt - +d.startedAt);
        if (d.recoveryMs != null) send("recovery_ms", d.recoveryMs);
        if (d.detectionMs != null) send("detection_ms", d.detectionMs);
        const c = traffic.get(d.id);
        if (c && gateway) {
          send("http_total", c.total);
          send("ok_total", c.ok);
          send("4xx_total", c.client);
          send("5xx_total", c.server);
          send("ms_total", c.ms);
          send("gateway_errors_total", c.gateway);
          send("upstream_errors_total", c.upstream);
          buckets.forEach((edge, i) =>
            emit(
              "latency_bucket",
              labels + ',le="' + (Number.isFinite(edge) ? edge : "+Inf") + '"',
              c.bins[i],
            ),
          );
        }
        if (d.role !== "ACTIVE") continue;
        const observe = (metric: Metric, value: number) => {
          if (Number.isFinite(value)) obs[metric] = { release: d.id, value };
        };
        send("healthy", Number(d.condition === "HEALTHY"));
        observe(
          "unavailable",
          Number(["UNAVAILABLE", "UNHEALTHY"].includes(d.condition)),
        );
        if (d.container) {
          const r = await resources(d).catch(() => null);
          if (r) {
            for (const [key, value] of Object.entries(r)) send(key, value);
            if (r.running && Number.isFinite(r.memory))
              readings.set(d.id, {
                cpu: r.cpu,
                memory: r.memory,
                observed: Date.now(),
              });
            observe("cpu", r.cpu);
            observe("memory", (100 * r.memory) / r.limit);
          }
        }
        if (c && gateway) {
          c.recent = c.recent.filter((s) => Date.now() - s.at < 15000);
          if (c.recent.length) {
            observe(
              "errors",
              (100 * c.recent.filter((s) => s.status >= 400).length) /
                c.recent.length,
            );
            observe(
              "latency",
              c.recent.reduce((sum, s) => sum + s.ms, 0) / c.recent.length,
            );
          }
        }
      }
      await evaluate(db, p.id, obs).catch(() =>
        console.error("Alert evaluation deferred"),
      );
    }
    output =
      lines.join("\n") +
      "\nforge_collected_seconds " +
      Date.now() / 1000 +
      "\n";
  } catch {
    console.error("Metrics collection delayed");
  } finally {
    sampling = false;
  }
}
// Keep one bounded, recent aggregate per release, independent of dashboard visits.
let archiving = false;
async function archive() {
  if (archiving) return;
  archiving = true;
  try {
    if (!(await available())) return;
    const records = await db.deployment.findMany({
      where: { deployedAt: { gte: new Date(Date.now() - 86400000) } },
      orderBy: { deployedAt: "desc" },
      take: 40,
    });
    for (const d of records) {
      const prior = d.performance as { to?: number } | null;
      if (
        prior?.to &&
        d.role !== "ACTIVE" &&
        d.finishedAt &&
        prior.to * 1000 >= +d.finishedAt - 8000
      )
        continue;
      const { summary } = await measurements(d, 900);
      if (summary.samples && summary.to !== prior?.to)
        await db.deployment.updateMany({
          where: { id: d.id },
          data: { performance: { ...summary, windowSeconds: 900 } },
        });
    }
  } catch {
    /* Optional storage outages never block deployment or alert evaluation. */
  } finally {
    archiving = false;
  }
}
export function startCollector() {
  const server = createServer((req, res) => {
    if (req.url !== "/metrics" || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.end(output);
  });
  server.on("error", () => console.error("Metrics listener unavailable"));
  server.listen(59100, "127.0.0.1", () => {
    void collect();
    setInterval(collect, 2000).unref();
    setInterval(archive, 60000).unref();
  });
}
