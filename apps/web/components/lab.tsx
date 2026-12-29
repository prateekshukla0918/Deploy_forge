"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type {
  LabEvent,
  LabSample,
  LabAlert,
  LabReport,
} from "@deployforge/shared";
import { api, message } from "@/lib/api";
import { Button, buttonVariants } from "./ui/button";
import { Download, ArrowUpRight } from "lucide-react";

export function useLab<T>(path: string, interval = 2500) {
  const [result, set] = useState<{ path: string; data?: T; error?: string }>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!path) return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await api<T>(path);
        if (alive) set({ data, path });
      } catch (e) {
        if (alive) set({ path, error: message(e) });
      }
      if (alive) timer = setTimeout(poll, interval);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, interval, revision]);
  return {
    ...(result?.path === path ? result : {}),
    reload: () => refresh((n) => n + 1),
  };
}
export const fmt = (value: number | null | undefined, unit = "", factor = 1) =>
  value == null
    ? "—"
    : Number((value / factor).toFixed(2)).toLocaleString() + unit;
export const stamp = (date: string | number | null) =>
  date ? new Date(date).toLocaleString() : "—";
export function Badge({ state }: { state: string }) {
  const color = ["COMPLETED", "RECOVERED", "RESOLVED", "STABLE"].includes(state)
    ? "text-emerald-300 bg-emerald-400/10"
    : ["UNAVAILABLE", "FAILED", "OPEN"].includes(state)
      ? "text-red-300 bg-red-400/10"
      : "text-orange-300 bg-orange-400/10";
  return (
    <span
      className={
        "inline-flex items-center gap-2 text-[11px] tracking-wider font-semibold px-2 py-1 rounded " +
        color
      }
    >
      <i className="rounded-full size-1.5 bg-current" />
      {state}
    </span>
  );
}
export function Timeline({ events }: { events: LabEvent[] }) {
  return (
    <ol className="border-l ml-1 mt-4 space-y-4 pl-5">
      {[...events]
        .sort((a, b) => a.at - b.at)
        .map(({ at, title, detail }, i) => (
          <li key={i} className="relative text-sm break-words">
            <i
              className={
                "absolute -left-[25px] size-2 rounded-full top-2 " +
                (/recover|verif|complet|resolv|restor/i.test(title)
                  ? "bg-emerald-400"
                  : /detect|inject|fail|incident|reject/i.test(title)
                    ? "bg-red-400"
                    : "bg-orange-300")
              }
            />
            <div className="flex gap-2 items-baseline justify-between flex-wrap">
              <strong>{title}</strong>
              <time className="text-xs text-zinc-400 tabular-nums">
                {new Date(at).toLocaleTimeString()}
              </time>
            </div>
            <p className="text-xs mt-1">{detail}</p>
          </li>
        ))}
    </ol>
  );
}
export function Evidence({
  project,
  release,
  alerts,
}: {
  project: string;
  release: string;
  alerts: LabAlert[];
}) {
  return (
    <section className="panel space-y-3">
      <h2>Related evidence</h2>
      <div className="flex gap-4 flex-wrap text-sm text-primary">
        {[
          [
            `/projects/${project}/deployments?release=${release}`,
            "Release " + release.slice(0, 8),
          ],
          [
            "/observability?project=" + project + "&tab=Alerts",
            "Monitoring alerts",
          ],
          ["/infrastructure?project=" + project, "Live infrastructure"],
        ].map(([url, label]) => (
          <Link key={url} href={url} className="flex gap-1">
            {label}
            <ArrowUpRight />
          </Link>
        ))}
      </div>
      {alerts.length ? (
        alerts.map((a) => (
          <div key={a.id} className="border-t pt-2 text-sm">
            <strong>{a.reason}</strong>
            <p>
              {stamp(a.createdAt)} · {a.resolvedAt ? "Cleared" : "Open"}
            </p>
          </div>
        ))
      ) : (
        <p className="text-sm">No alerts recorded in this window.</p>
      )}
    </section>
  );
}
export function Tiles({ values }: { values: [string, string | number][] }) {
  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      {values.map(([label, v]) => (
        <div key={label} className="rounded-xl border p-4 bg-[#151518]">
          <p className="text-xs mb-2">{label}</p>
          <strong className="text-xl tabular-nums">{v}</strong>
        </div>
      ))}
    </div>
  );
}
function Plot({
  samples,
  label,
  field,
  unit,
  color,
}: {
  samples: LabSample[];
  label: string;
  field: "cpu" | "memory" | "ms" | "ok";
  unit: string;
  color: string;
}) {
  const points = samples.flatMap((s) => {
    const v =
      field === "ok"
        ? s.status >= 200 && s.status < 300 && s.release
          ? 100
          : 0
        : s[field];
    return v == null
      ? []
      : [{ x: s.at, y: v / (field === "memory" ? 1048576 : 1) }];
  });
  const max = Math.max(1, ...points.map((p) => p.y)),
    start = samples[0]?.at ?? 0,
    duration = Math.max(1, (samples.at(-1)?.at ?? 0) - start);
  const x = (at: number) => 6 + ((at - start) / duration) * 388;
  const y = (v: number) => 86 - (v / max) * 72;
  const fault = samples.filter((s) => s.phase === "Fault");
  return (
    <div className="min-w-0 rounded-xl border bg-[#131315] p-4">
      <div className="flex justify-between gap-2 text-sm">
        <strong>{label}</strong>
        <span style={{ color }}>
          {points.length ? fmt(points.at(-1)?.y, unit) : "—"}
        </span>
      </div>
      {points.length ? (
        <svg
          viewBox="0 0 400 104"
          className="w-full mt-1 overflow-visible"
          role="img"
          aria-label={label + " over time"}
        >
          {fault.length > 0 && (
            <rect
              x={x(fault[0].at)}
              y="5"
              height="88"
              width={Math.max(1, x(fault.at(-1)!.at) - x(fault[0].at))}
              fill="#f7944312"
            />
          )}
          {[14, 50, 86].map((t) => (
            <path
              key={t}
              stroke="#323239"
              d={"M6 " + t + "H394"}
              strokeDasharray="3 4"
            />
          ))}
          {points.map((p, i) => {
            const prior = points[i - 1];
            return (
              <g key={p.x}>
                {prior &&
                  p.x - prior.x <
                    (field === "ok" || field === "ms" ? 1550 : 5200) && (
                    <path
                      stroke={color}
                      strokeWidth="2"
                      fill="none"
                      d={`M${x(prior.x)} ${y(prior.y)} ${field === "ok" ? "H" + x(p.x) + "V" + y(p.y) : "L" + x(p.x) + " " + y(p.y)}`}
                    />
                  )}
                <circle cx={x(p.x)} cy={y(p.y)} r="2.4" fill={color}>
                  <title>
                    {stamp(p.x)} · {fmt(p.y, unit)}
                  </title>
                </circle>
              </g>
            );
          })}
        </svg>
      ) : (
        <p className="text-sm py-8">Awaiting samples</p>
      )}
      <div className="text-xs text-zinc-400 flex justify-between">
        <span>0 s</span>
        <span>
          {points.length
            ? "Peak " +
              fmt(
                max === 1 && points.every((p) => p.y < 1)
                  ? Math.max(...points.map((p) => p.y))
                  : max,
                unit,
              )
            : "—"}
        </span>
        <span>{fmt(duration, " s", 1000)}</span>
      </div>
    </div>
  );
}
export function Report({ id }: { id: string }) {
  const { data: r, error, reload } = useLab<LabReport>("lab/" + id, 1300);
  const [failure, set] = useState("");
  if (!r) return <p role="status">{error || "Loading experiment…"}</p>;
  const total = r.stats.All;
  return (
    <div className="space-y-5">
      <div className="panel space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <Badge state={r.state} />
          <div className="flex flex-wrap gap-2">
            {!r.endedAt && (
              <Button
                variant="outline"
                disabled={r.cancelled}
                onClick={async () => {
                  try {
                    await api("lab/" + id + "/cancel", "POST");
                    reload();
                  } catch (e) {
                    set(message(e));
                  }
                }}
              >
                {r.cancelled ? "Cancelling…" : "Cancel experiment"}
              </Button>
            )}
            {r.incident && (
              <Link
                href={"/incidents?id=" + r.incident.id}
                className={buttonVariants({ variant: "outline" })}
              >
                Review incident
              </Link>
            )}
            <a
              className={buttonVariants()}
              href={"/api/lab/" + id + "?download=1"}
              download
            >
              <Download />
              Export JSON
            </a>
          </div>
        </div>
        <p>{r.outcome || r.expected}</p>
        <p className="text-xs">
          Run {id.slice(0, 8)} · {stamp(r.createdAt)} · {r.probeMs} ms target
          interval · {fmt(total.duration, " s", 1000)} observed
        </p>
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
      </div>
      <Tiles
        values={[
          ["Availability", fmt(total.availability, "%")],
          ["Failed probes", total.failed + " / " + total.total],
          ["Detection", fmt(r.detectionMs, " ms")],
          ["Recovery", fmt(r.recoveryMs, " ms")],
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px]">
        <div className="space-y-4 min-w-0">
          <div className="flex justify-between gap-2 flex-wrap">
            <h2>Probe measurements</h2>
            <p className="text-xs">Orange band · fault window</p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {(
              [
                ["ok", "Availability", "%", "#52d6b0"],
                ["ms", "Latency", " ms", "#ff985c"],
                ["cpu", "CPU", "%", "#a797ff"],
                ["memory", "Memory", " MiB", "#75bbff"],
              ] as const
            ).map(([field, label, unit, color]) => (
              <Plot
                key={field}
                {...{ field, label, unit, color }}
                samples={r.samples}
              />
            ))}
          </div>
          <div className="panel overflow-x-auto">
            <h2>Phase comparison</h2>
            <table className="w-full text-sm text-right mt-3 whitespace-nowrap">
              <thead>
                <tr>
                  {["Signal", "Baseline", "Fault", "After"].map((t) => (
                    <th key={t} className="py-2 px-1 first:text-left">
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["availability", "Availability", "%", 1],
                    ["ok", "Successful", "", 1],
                    ["failed", "Failed", "", 1],
                    ["mean", "Mean", " ms", 1],
                    ["p95", "P95", " ms", 1],
                    ["cpu", "Peak CPU", "%", 1],
                    ["memory", "Peak memory", " MiB", 1048576],
                    ["duration", "Duration", " s", 1000],
                  ] as const
                ).map(([k, label, unit, factor]) => (
                  <tr key={k} className="border-t">
                    <td className="py-2 text-zinc-400 text-left">{label}</td>
                    {["Baseline", "Fault", "After"].map((t) => (
                      <td key={t} className="px-1 tabular-nums">
                        {fmt(r.stats[t][k], unit, factor)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Evidence
            project={r.projectId}
            release={r.deploymentId}
            alerts={r.alerts}
          />
        </div>
        <aside className="panel min-w-0">
          <h2>Execution timeline</h2>
          <div className="text-xs mt-2 space-y-1">
            <p>Interruption · {fmt(r.downtimeMs, " ms")}</p>
            <p>Recovery attempts · {r.attempts}</p>
            <p>First alert · {fmt(r.alertMs, " ms")}</p>
          </div>
          <Timeline
            events={[
              ...r.timeline,
              ...r.events.map((e) => ({
                at: +new Date(e.time),
                title: e.kind,
                detail: e.detail,
              })),
              ...r.alerts.map((a) => ({
                at: +new Date(a.createdAt),
                title: "Alert",
                detail: a.reason,
              })),
            ]}
          />
        </aside>
      </div>
    </div>
  );
}
