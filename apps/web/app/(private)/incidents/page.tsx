"use client";
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Siren } from "lucide-react";
import type { LabIncident, LabAlert } from "@deployforge/shared";
import {
  useLab,
  Timeline,
  Tiles,
  Badge,
  Evidence,
  stamp,
  fmt,
} from "@/components/lab";
import { Button } from "@/components/ui/button";
import { api, message } from "@/lib/api";
type Detail = LabIncident & {
  alerts: LabAlert[];
  events: { time: string; kind: string; detail: string }[];
  logs: { time: string; source: string; message: string }[];
};
export default function Incidents() {
  const id = useSearchParams().get("id");
  const { data: rows, error } = useLab<LabIncident[]>(id ? "" : "incidents");
  const {
    data: i,
    error: detailError,
    reload,
  } = useLab<Detail>(id ? "incidents/" + id : "");
  const [failure, set] = useState("");
  async function act(action: string) {
    try {
      await api("incidents/" + id + "/" + action, "POST");
      reload();
    } catch (e) {
      set(message(e));
    }
  }
  return (
    <>
      <header className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <small className="flex gap-2 items-center">
            <Siren /> OPERATIONS / HISTORY
          </small>
          <h1 className="mt-2">{i?.project.name ?? "Incidents"}</h1>
        </div>
        <Link
          className="text-primary text-sm"
          href={id ? "/incidents" : "/resilience"}
        >
          {id ? "← All incidents" : "Resilience Lab ↗"}
        </Link>
      </header>
      {error || detailError || failure ? (
        <p className="error" role="alert">
          {error || detailError || failure}
        </p>
      ) : null}
      {!id && (
        <div className="panel divide-y">
          {!rows ? (
            <p>Loading history…</p>
          ) : !rows.length ? (
            <p>No incidents recorded.</p>
          ) : (
            rows.map((r) => (
              <Link
                key={r.id}
                className="flex items-center justify-between gap-3 flex-wrap py-4"
                href={"/incidents?id=" + r.id}
              >
                <div>
                  <strong>
                    {r.project.name} · {r.kind}
                  </strong>
                  <p className="text-sm">
                    {stamp(r.detectedAt)} ·{" "}
                    {r.experimentId
                      ? "Controlled experiment"
                      : "Application failure"}{" "}
                    · {r.action}
                  </p>
                </div>
                <Badge state={r.status} />
              </Link>
            ))
          )}
        </div>
      )}
      {i && (
        <>
          <section className="panel space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <Badge state={i.status} />
              <div className="flex gap-3 items-center flex-wrap">
                {i.experimentId && (
                  <Link
                    className="text-sm text-primary"
                    href={"/resilience?run=" + i.experimentId}
                  >
                    Experiment report ↗
                  </Link>
                )}
                {!i.acknowledgedAt ? (
                  <Button onClick={() => act("acknowledge")}>
                    Acknowledge
                  </Button>
                ) : !i.resolvedAt ? (
                  <Button
                    disabled={!i.recoveredAt}
                    onClick={() => act("resolve")}
                  >
                    Resolve incident
                  </Button>
                ) : null}
              </div>
            </div>
            <h2>
              {i.kind} · {i.action}
            </h2>
            <p>{i.reason}</p>
          </section>
          <Tiles
            values={[
              ["Detected", new Date(i.detectedAt).toLocaleTimeString()],
              ["Observed downtime", fmt(i.downtimeMs, " ms")],
              ["Recovery attempts", i.attempts],
              [
                "Recovered",
                i.recoveredAt
                  ? new Date(i.recoveredAt).toLocaleTimeString()
                  : "—",
              ],
            ]}
          />
          <div className="grid lg:grid-cols-2 gap-4">
            <section className="panel">
              <h2>Incident timeline</h2>
              <Timeline
                events={[
                  {
                    title: "Detected",
                    at: +new Date(i.detectedAt),
                    detail: i.kind + " · " + i.action,
                  },
                  ...i.events.map((e) => ({
                    at: +new Date(e.time),
                    title: e.kind,
                    detail: e.detail,
                  })),
                  ...i.alerts.map((a) => ({
                    at: +new Date(a.createdAt),
                    title: "Alert",
                    detail: a.reason,
                  })),
                  ...[
                    ["Recovered", i.recoveredAt],
                    ["Acknowledged", i.acknowledgedAt],
                    ["Resolved", i.resolvedAt],
                  ].flatMap(([title, time]) =>
                    time
                      ? [
                          {
                            title: title!,
                            at: +new Date(time),
                            detail: stamp(time),
                          },
                        ]
                      : [],
                  ),
                ]}
              />
            </section>
            <div className="space-y-4 min-w-0">
              <Evidence
                project={i.projectId}
                release={i.deploymentId}
                alerts={i.alerts}
              />
              <section className="panel">
                <h2>Related logs</h2>
                <div className="mt-3 space-y-2 font-mono text-xs text-zinc-400 max-h-96 overflow-auto">
                  {i.logs.length
                    ? [...i.logs].reverse().map((l, n) => (
                        <div className="break-all" key={n}>
                          {new Date(l.time).toLocaleTimeString()} · {l.source} ·{" "}
                          {l.message}
                        </div>
                      ))
                    : "No retained logs in this window."}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </>
  );
}
