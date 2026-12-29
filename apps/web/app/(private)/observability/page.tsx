"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Project } from "@deployforge/shared";
import { Activity, Download, Bell, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Resource } from "@/components/projects";
import { Button } from "@/components/ui/button";
import { api, message } from "@/lib/api";
type Release = {
  events: { time: string }[];
  id: string;
  sha: string;
  branch: string;
  stage: string;
  phase: string;
  role: string;
  condition: string;
  checkedAt: string | null;
  health: string;
  createdAt: string;
  startedAt: string;
  deployedAt: string;
  buildStartedAt: string;
  builtAt: string;
  recoveryMs: number | null;
  detectionMs: number | null;
};
type Rule = {
  metric: string;
  seconds: number;
  severity: string;
  enabled: boolean;
  threshold: number;
};
type Data = {
  releases: Release[];
  rules: Rule[];
  alerts: {
    id: string;
    severity: string;
    reason: string;
    createdAt: string;
    resolvedAt: string | null;
    acknowledgedAt: string | null;
  }[];
  events: {
    id: number;
    time: string;
    detail: string;
    kind: string;
    duration: number | null;
  }[];
};
type Numbers = Record<string, number | null>;
type Stats = {
  summary: Numbers;
  points: (Numbers & { time: number })[];
  current: Numbers | null;
};
type Line = {
  id: number | string;
  time: string;
  level: string;
  source: string;
  message: string;
  deploymentId: string;
};
const fmt = (v: number | null | undefined, suffix = "", factor = 1) =>
  v == null ? "—" : Number((v / factor).toFixed(3)).toLocaleString() + suffix;
const stamp = (v: number | null) =>
  v ? new Date(v * 1000).toLocaleString() : "—";
const duration = (a: string, b: string) =>
  a && b ? new Date(b).getTime() - new Date(a).getTime() : null;
function useFeed<T>(url: string, delay = 5000, revision = 0) {
  const [result, set] = useState<{ url: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!url) return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await api<T>(url);
        if (alive) set({ url, data });
      } catch (e) {
        if (alive) set({ url, error: message(e) });
      }
      if (alive) timer = setTimeout(poll, delay);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [url, delay, revision]);
  return result?.url === url ? result : { url };
}
function Chart({
  title,
  field,
  data,
  unit,
  factor = 1,
  range,
}: {
  title: string;
  field: string;
  data: Stats;
  unit: string;
  factor?: number;
  range: number;
}) {
  const points = data.points.filter((p) => p[field] != null);
  const max = Math.max(...points.map((p) => p[field]!), 0);
  const end = data.summary.to ?? 0;
  const x = (t: number) => Math.max(0, 440 * (1 - (end - t) / range));
  const y = (v: number) => 106 - (96 * v) / (max || 1);
  return (
    <div className="panel">
      <div className="flex items-center justify-between gap-2">
        <h2>{title}</h2>
        <span className="font-mono text-sm text-orange-300">
          {fmt(points.at(-1)?.[field], unit, factor)}
        </span>
      </div>
      {points.length < 2 ? (
        <p className="py-10 text-sm">Insufficient samples in this window</p>
      ) : (
        <>
          <p className="text-xs mt-3">Peak {fmt(max, unit, factor)}</p>
          <svg
            className="w-full h-32"
            viewBox="0 0 440 115"
            preserveAspectRatio="none"
            role="img"
            aria-label={title + " over time"}
          >
            {[10, 42, 74, 106].map((v) => (
              <path
                key={v}
                d={"M0 " + v + " H440"}
                stroke="#303034"
                strokeDasharray="3 4"
              />
            ))}
            <path
              d={points
                .map(
                  (p, i) =>
                    (!i ||
                    p.time - points[i - 1].time > Math.max(12, range / 60)
                      ? "M"
                      : "L") +
                    x(p.time) +
                    " " +
                    y(p[field]!),
                )
                .join(" ")}
              stroke="#ff985f"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
            {points.map((p) => (
              <circle
                key={p.time}
                cx={x(p.time)}
                cy={y(p[field]!)}
                r="2"
                fill="#ffac78"
              >
                <title>
                  {stamp(p.time)} · {fmt(p[field], unit, factor)}
                </title>
              </circle>
            ))}
          </svg>
          <div className="flex justify-between text-xs text-neutral-500">
            <span>{new Date((end - range) * 1000).toLocaleTimeString()}</span>
            <span>Latest</span>
          </div>
        </>
      )}
    </div>
  );
}
const windows = [
  ["300", "5 minutes"],
  ["900", "15 minutes"],
  ["3600", "1 hour"],
  ["86400", "24 hours"],
];
const ruleNames: Record<string, string> = {
  cpu: "CPU usage (%)",
  memory: "Memory usage (%)",
  errors: "HTTP errors (%)",
  latency: "Mean latency (ms)",
  unavailable: "Application unavailable",
  failed: "Failed deployment",
  rollback: "Automatic rollback",
};
function Alerts({
  data,
  base,
  refresh,
}: {
  data: Data;
  base: string;
  refresh: () => void;
}) {
  const [key, select] = useState("cpu"),
    [note, set] = useState("");
  const rule = data.rules.find((r) => r.metric === key)!;
  async function save(path: string, method: string, body?: object) {
    try {
      await api(base + path, method, body);
      set(body ? "Rule saved" : "Acknowledged");
      refresh();
    } catch (e) {
      set(message(e));
    }
  }
  return (
    <>
      <form
        className="panel form"
        key={key}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save("/rule", "PUT", {
            metric: key,
            threshold: Number(f.get("threshold")),
            seconds: Number(f.get("seconds")),
            enabled: f.has("enabled"),
            severity: f.get("severity"),
          });
        }}
      >
        <h2>Alert rules</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label>
            Signal
            <select
              value={key}
              onChange={(e) => {
                select(e.target.value);
                set("");
              }}
            >
              {data.rules.map((r) => (
                <option key={r.metric} value={r.metric}>
                  {ruleNames[r.metric]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Threshold
            <input
              name="threshold"
              type="number"
              required
              min="0.001"
              step="any"
              readOnly={["failed", "rollback", "unavailable"].includes(key)}
              defaultValue={rule.threshold}
            />
          </label>
          <label>
            Evaluation duration (s)
            <input
              name="seconds"
              type="number"
              required
              min="1"
              max="600"
              defaultValue={rule.seconds}
            />
          </label>
          <label>
            Severity
            <select name="severity" defaultValue={rule.severity}>
              <option>warning</option>
              <option>critical</option>
            </select>
          </label>
        </div>
        <p className="text-xs">
          HTTP rules use a 15-second window. Event rules use one occurrence.
          Resolved alerts have a 30-second cooldown.
        </p>
        <div className="flex gap-4 items-center">
          <label className="flex! items-center">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={rule.enabled}
            />
            Enabled
          </label>
          <Button>Save rule</Button>
        </div>
        {note && <p role="status">{note}</p>}
      </form>
      <h2>Alert history</h2>
      {data.alerts.map((a) => (
        <div
          key={a.id}
          className="panel flex gap-3 flex-wrap justify-between items-center"
        >
          <div>
            <strong
              className={a.resolvedAt ? "text-emerald-400" : "text-orange-300"}
            >
              {a.resolvedAt ? "Resolved" : "Active"} · {a.severity}
            </strong>
            <p>{a.reason}</p>
            <p className="text-xs">
              {new Date(a.createdAt).toLocaleString()}{" "}
              {a.resolvedAt && " → " + new Date(a.resolvedAt).toLocaleString()}{" "}
              {a.acknowledgedAt && " · Acknowledged"}
            </p>
          </div>
          {!a.acknowledgedAt && (
            <Button
              variant="outline"
              onClick={() => save("/alerts/" + a.id + "/ack", "POST")}
            >
              Acknowledge
            </Button>
          )}
        </div>
      ))}
      {!data.alerts.length && <p>No alerts recorded.</p>}
    </>
  );
}
function Logs({ base, range }: { base: string; range: string }) {
  const [q, search] = useState(""),
    [source, select] = useState(""),
    [level, severity] = useState(""),
    [paused, pause] = useState(false);
  const url =
    base +
    "/logs?" +
    new URLSearchParams({
      range,
      search: q,
      ...(source ? { source } : {}),
      ...(level ? { level } : {}),
    });
  const { data, error } = useFeed<Line[]>(url, paused ? 3600000 : 2500);
  return (
    <div className="panel space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <h2>Live logs</h2>
        <a
          className="inline-flex items-center gap-2 text-primary"
          href={"/api/" + url + "&download=1"}
        >
          <Download />
          Export logs
        </a>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <input
          type="search"
          placeholder="Search logs"
          aria-label="Search logs"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Source"
          value={source}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">All sources</option>
          {[
            "nginx",
            "app",
            "engine",
            "git",
            "build",
            "health",
            "event",
            "rollback",
          ].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Severity filter"
          value={level}
          onChange={(e) => severity(e.target.value)}
        >
          <option value="">All levels</option>
          <option>info</option>
          <option>warning</option>
          <option>error</option>
        </select>
      </div>
      <button
        className="text-orange-300 cursor-pointer"
        onClick={() => pause(!paused)}
      >
        {paused ? "Resume" : "Pause"}
      </button>{" "}
      <span className="text-xs text-neutral-400">
        Newest 150 entries · export up to 1,000
      </span>
      <div
        className="bg-black rounded-xl p-4 font-mono text-xs break-all max-h-[60vh] overflow-auto"
        tabIndex={0}
      >
        {error ||
          (!data
            ? "Connecting…"
            : !data.length
              ? "No matching logs"
              : data.map((l) => (
                  <div className="py-1" key={l.id}>
                    <span className="text-neutral-400">
                      {new Date(l.time).toLocaleString()} ·{" "}
                      {l.deploymentId.slice(0, 8)}{" "}
                    </span>
                    <span className="text-primary">{l.source}</span>{" "}
                    <span className={l.level === "error" ? "text-red-400" : ""}>
                      {l.message}
                    </span>
                  </div>
                )))}
      </div>
    </div>
  );
}
function Compare({
  base,
  range,
  list,
}: {
  base: string;
  range: string;
  list: Release[];
}) {
  const [left, a] = useState(list[0]?.id),
    [right, b] = useState(list[1]?.id);
  const url = (id: string) =>
    id ? base + "/metrics?range=" + range + "&release=" + id : "";
  const first = useFeed<Stats>(url(left), 15000),
    second = useFeed<Stats>(url(right), 15000);
  if (list.length < 2) return <p>Two promoted releases are required.</p>;
  return (
    <section className="panel space-y-5">
      <h2>Release comparison</h2>
      <p>
        Observed windows and workloads can differ. These measurements alone
        cannot establish cause.
      </p>
      <div className="grid sm:grid-cols-2 gap-4">
        {[first, second].map(({ data }, i) => (
          <div key={i}>
            <select
              aria-label={"Release " + (i + 1)}
              value={i ? right : left}
              onChange={(e) => (i ? b : a)(e.target.value)}
            >
              {list.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.sha.slice(0, 10)} ·{" "}
                  {new Date(d.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
            {data && (
              <p className="text-xs mt-2">
                {stamp(data.summary.from)} – {stamp(data.summary.to)} ·{" "}
                {data.summary.samples} CPU samples ·{" "}
                {fmt(data.summary.requests)} requests
              </p>
            )}
          </div>
        ))}
      </div>
      {first.error ||
        second.error ||
        (!first.data || !second.data ? (
          "Reading Prometheus…"
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Measurement</th>
                  <th>Release 1</th>
                  <th>Release 2</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["rps", "Requests/s"],
                  ["errors", "Error rate (%)"],
                  ["latency", "Mean (ms)"],
                  ["p95", "P95 bucket (ms)"],
                  ["cpu", "CPU (%)"],
                  ["memory", "Memory (MiB)"],
                  ["duration", "Deployment (ms)"],
                ].map(([k, l]) => (
                  <tr key={k} className="border-t">
                    <td className="py-3">{l}</td>
                    {[first.data!, second.data!].map((v, i) => {
                      const r = list.find((r) => r.id === (i ? right : left))!;
                      return (
                        <td key={i}>
                          {fmt(
                            k === "duration"
                              ? duration(
                                  r.startedAt,
                                  r.events[0]?.time ?? r.deployedAt,
                                )
                              : v.summary[k],
                            "",
                            k === "memory" ? 1048576 : 1,
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      <p className="text-xs">
        — Insufficient data. Percentiles show histogram bucket upper bounds.
      </p>
    </section>
  );
}
function Workspace({ projects }: { projects: Project[] }) {
  const params = useSearchParams();
  const [id, pick] = useState(
      projects.find((p) => p.id === params.get("project"))?.id ??
        projects[0]?.id,
    ),
    [range, windowSize] = useState("900"),
    [tab, change] = useState(
      params.get("tab") === "Alerts" ? "Alerts" : "Overview",
    ),
    [revision, refresh] = useState(0);
  const base = "projects/" + id + "/monitoring";
  const { data, error } = useFeed<Data>(id ? base : "", 3500, revision);
  const active = data?.releases.find((r) => r.role === "ACTIVE");
  const stats = useFeed<Stats>(
    active && tab === "Overview"
      ? base + "/metrics?release=" + active.id + "&range=" + range
      : "",
  );
  const s = stats.data?.summary,
    c = stats.data?.current;
  if (!projects.length) return <p>Create a project to monitor applications.</p>;
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <select
          aria-label="Application"
          className="flex-1 min-w-40"
          value={id}
          onChange={(e) => pick(e.target.value)}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Time range"
          className="w-auto"
          value={range}
          onChange={(e) => windowSize(e.target.value)}
        >
          {windows.map(([v, l]) => (
            <option key={v} value={v}>
              Last {l}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-4 sm:gap-7 border-b text-sm">
        {["Overview", "Logs", "Alerts", "Compare"].map((t) => (
          <button
            key={t}
            aria-pressed={t === tab}
            className="cursor-pointer pb-3 aria-pressed:border-b-2 aria-pressed:text-primary aria-pressed:border-primary"
            onClick={() => change(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && !data && <p>Loading monitoring settings…</p>}
      {data && tab === "Overview" && (
        <>
          <div className="flex justify-between items-center flex-wrap gap-3">
            <div>
              <span className="inline-flex items-center gap-2">
                <Activity className="text-primary" />
                {active?.condition ?? "No active release"} ·{" "}
                {active?.sha.slice(0, 9)}
              </span>
              <p className="text-xs">Last sample {stamp(s?.to ?? null)}</p>
            </div>
            <Link
              href={"/projects/" + id + "/deployments"}
              className="flex gap-1 text-primary"
            >
              Deployments <ArrowUpRight />
            </Link>
          </div>
          {stats.error && (
            <p role="alert" className="panel text-orange-300">
              {stats.error}
            </p>
          )}
          {active && !s && !stats.error && <p>Reading Prometheus…</p>}
          {s && stats.data && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  ["Requests", fmt(s.requests)],
                  ["Success (2xx/3xx)", fmt(s.success)],
                  ["4xx / 5xx", fmt(s.client) + " / " + fmt(s.server)],
                  ["Uptime", fmt(c?.uptime, " min", 60)],
                ].map(([k, v]) => (
                  <div className="panel" key={k}>
                    <p className="text-xs">{k}</p>
                    <h2 className="mt-2">{v}</h2>
                  </div>
                ))}
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                {(
                  [
                    ["CPU usage", "cpu", "%", 1],
                    ["Memory", "memory", " MiB", 1048576],
                    ["Throughput", "rps", " req/s", 1],
                    ["Mean response", "latency", " ms", 1],
                    ["HTTP errors", "errors", "%", 1],
                  ] as const
                ).map(([title, field, unit, factor]) => (
                  <Chart
                    key={field}
                    title={title}
                    field={field}
                    unit={unit}
                    factor={factor}
                    data={stats.data!}
                    range={+range}
                  />
                ))}
                <div className="panel text-sm space-y-3">
                  <h2>Container & gateway</h2>
                  <p>
                    {c?.running === 1
                      ? "Running"
                      : c?.running === 0
                        ? "Stopped"
                        : "Status unavailable"}{" "}
                    · {fmt(c?.restarts)} restarts ·{" "}
                    {fmt(c?.limit, " MiB", 1048576)} limit
                  </p>
                  <p>
                    RX / TX · {fmt(c?.rx, " KiB", 1024)} /{" "}
                    {fmt(c?.tx, " KiB", 1024)}
                  </p>
                  <p>
                    Gateway / upstream 5xx · {fmt(s.gateway)} /{" "}
                    {fmt(s.upstream)}
                  </p>
                  <p>
                    P50 / P95 / P99 · {fmt(s.p50)} / {fmt(s.p95)} / {fmt(s.p99)}{" "}
                    ms
                  </p>
                  <p className="text-xs">
                    Histogram upper bounds · {s.samples} CPU samples ·{" "}
                    {fmt(s.seconds, " s")} observed · — insufficient data
                  </p>
                </div>
              </div>
            </>
          )}
          <section className="panel space-y-3">
            <h2 className="flex gap-2 items-center">
              <Bell />
              Recent alerts
            </h2>
            {data.alerts.slice(0, 4).map((a) => (
              <p key={a.id}>
                {a.resolvedAt ? "Resolved" : "Active"} · {a.reason}
              </p>
            ))}
            {!data.alerts.length && <p>No alerts recorded.</p>}
          </section>
          <section className="panel space-y-3">
            <h2>Deployment & rollback events</h2>
            {active && (
              <p className="text-sm">
                Build{" "}
                {fmt(duration(active.buildStartedAt, active.builtAt), " ms")} ·
                Initial deployment{" "}
                {fmt(
                  duration(
                    active.startedAt,
                    active.events[0]?.time ?? active.deployedAt,
                  ),
                  " ms",
                )}
              </p>
            )}
            {data.releases
              .filter((r) => r.detectionMs != null)
              .slice(0, 3)
              .map((r) => (
                <p className="text-sm" key={r.id}>
                  {r.sha.slice(0, 9)} · Detection {fmt(r.detectionMs, " ms")} ·
                  Recovery {fmt(r.recoveryMs, " ms")}
                </p>
              ))}
            {data.events.slice(0, 15).map((e) => (
              <p className="text-sm break-all" key={e.id}>
                {new Date(e.time).toLocaleString()} · {e.kind} · {e.detail}{" "}
                {e.duration != null && fmt(e.duration, " ms")}
              </p>
            ))}
            {!data.events.length && <p>No release events yet.</p>}
          </section>
        </>
      )}
      {tab === "Logs" && <Logs base={base} range={range} />}
      {tab === "Alerts" && data && (
        <Alerts
          key={id}
          data={data}
          base={base}
          refresh={() => refresh((v) => v + 1)}
        />
      )}
      {tab === "Compare" && data && (
        <Compare
          key={id}
          base={base}
          range={range}
          list={data.releases.filter((r) => r.deployedAt)}
        />
      )}
    </>
  );
}
export default function Page() {
  const params = useSearchParams();
  return (
    <>
      <h1>Observability</h1>
      <Resource<Project[]> path="projects">
        {(projects) => (
          <Workspace key={params.toString()} projects={projects} />
        )}
      </Resource>
    </>
  );
}
