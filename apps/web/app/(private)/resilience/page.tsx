"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  FlaskConical,
  Cpu,
  Unplug,
  HeartPulse,
  MemoryStick,
  Network,
  PackageX,
  Trash2,
  ArrowUpRight,
  Play,
  ShieldCheck,
} from "lucide-react";
import type { LabIndex } from "@deployforge/shared";
import { Badge, Report, stamp, useLab } from "@/components/lab";
import { Button } from "@/components/ui/button";
import { api, message } from "@/lib/api";
const icons = {
  terminate: Unplug,
  missing: Trash2,
  unhealthy: HeartPulse,
  cpu: Cpu,
  memory: MemoryStick,
  latency: Network,
  deployment: PackageX,
};
export default function Lab() {
  const params = useSearchParams(),
    router = useRouter(),
    run = params.get("run");
  const { data, error } = useLab<LabIndex>("lab");
  const [chosen, choose] = useState(""),
    [kind, pick] = useState("terminate"),
    [seconds, duration] = useState(12),
    [failure, fail] = useState(""),
    [busy, setBusy] = useState(false);
  if (!data) return <p role="status">{error || "Loading lab…"}</p>;
  const project =
    data.projects.find((p) => p.id === chosen) ?? data.projects[0];
  const active = data.runs.find((e) => !e.outcome);
  const plan = data.plans[kind];
  const timed = ["cpu", "memory", "latency", "unhealthy"].includes(kind);
  const disabled =
    !project?.ready ||
    !!active ||
    busy ||
    (kind === "unhealthy" && !project?.standby);
  const title = (k: string) => data.plans[k]?.name ?? k;
  const prior = data.runs.find((e) => e.id === run);
  async function start() {
    if (
      disabled ||
      !confirm(
        "Run " +
          plan.name +
          " on " +
          project.name +
          "? " +
          plan.effect +
          " This disposable application may become unavailable.",
      )
    )
      return;
    setBusy(true);
    fail("");
    try {
      const r = await api<{ id: string }>("lab", "POST", {
        projectId: project.id,
        kind,
        seconds,
        confirm: true,
      });
      router.push("/resilience?run=" + r.id);
    } catch (e) {
      fail(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <small className="flex items-center gap-2">
            <FlaskConical /> LOCAL / RESILIENCE
          </small>
          <h1 className="mt-2">
            {run
              ? prior
                ? title(prior.kind)
                : "Experiment report"
              : "Resilience Lab"}
          </h1>
        </div>
        <Link
          className="text-primary text-sm"
          href={run ? "/resilience" : "/incidents"}
        >
          {run ? "← All experiments" : "Incident history ↗"}
        </Link>
      </header>
      {run ? (
        <Report id={run} />
      ) : (
        <>
          {active && (
            <Link
              href={"/resilience?run=" + active.id}
              className="panel flex gap-3 items-center"
            >
              <Badge state={active.state} />
              {title(active.kind)}
              <ArrowUpRight />
            </Link>
          )}
          <div className="grid lg:grid-cols-[1.3fr_1fr] gap-5">
            <section className="panel space-y-5">
              <label>
                Disposable application
                <select
                  value={project?.id ?? ""}
                  onChange={(e) => choose(e.target.value)}
                  disabled={!project}
                >
                  {!project && <option>No approved projects</option>}
                  {data.projects.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name} · {p.ready ? "Ready" : "Not ready"}
                    </option>
                  ))}
                </select>
              </label>
              {!project && (
                <p className="text-sm">
                  A local operator can provision a dedicated demo for your
                  account with{" "}
                  <code className="text-primary break-words">
                    npm run lab:prepare -- your-email
                  </code>
                  . Existing applications are excluded.
                </p>
              )}
              <div>
                <h2 className="mb-3">Choose a failure</h2>
                <div className="grid sm:grid-cols-2 gap-2">
                  {Object.keys(data.plans).map((k) => {
                    const Icon = icons[k as keyof typeof icons];
                    return (
                      <button
                        key={k}
                        aria-pressed={k === kind}
                        onClick={() => {
                          pick(k);
                          fail("");
                        }}
                        className="flex gap-3 p-3 items-center rounded-xl border text-left text-sm cursor-pointer hover:bg-white/5 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                      >
                        <Icon />
                        {title(k)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
            <section className="panel space-y-5 flex flex-col">
              <small className="flex items-center gap-2">
                <ShieldCheck /> CONTROLLED EXPERIMENT
              </small>
              <div>
                <h2>{plan.name}</h2>
                <p className="text-sm mt-2">{plan.effect}</p>
              </div>
              <dl className="space-y-2 text-sm">
                {[
                  ["Active release", project?.release?.slice(0, 8) ?? "—"],
                  ["Standby", project?.standby ? "Retained" : "None"],
                  ["Container limits", "0.5 CPU · 128 MiB"],
                  ["Gateway probes", "400 ms target"],
                ].map(([key, val]) => (
                  <div
                    key={key}
                    className="flex justify-between gap-2 border-b pb-2"
                  >
                    <dt className="text-zinc-400">{key}</dt>
                    <dd>{val}</dd>
                  </div>
                ))}
              </dl>
              {timed ? (
                <label>
                  Fault time limit · {seconds} seconds
                  <input
                    className="accent-orange-400"
                    type="range"
                    min="8"
                    max="20"
                    value={seconds}
                    onChange={(e) => duration(+e.target.value)}
                  />
                </label>
              ) : (
                <p className="text-xs">
                  Single injection · 45 second observation limit
                </p>
              )}
              {kind === "unhealthy" && !project?.standby && (
                <p className="text-sm">
                  Ask the operator to refresh the release pair with lab:prepare.
                </p>
              )}
              <Button className="mt-auto" onClick={start} disabled={disabled}>
                <Play />
                Start experiment
              </Button>
              {failure && (
                <p className="error" role="alert">
                  {failure}
                </p>
              )}
            </section>
          </div>
          <section className="panel space-y-4">
            <h2>Experiment history</h2>
            {data.runs.length ? (
              data.runs.map((r) => (
                <Link
                  key={r.id}
                  href={"/resilience?run=" + r.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm"
                >
                  <div>
                    <strong>{title(r.kind)}</strong>
                    <p>
                      {stamp(r.createdAt)} · {r.id.slice(0, 8)}
                    </p>
                  </div>
                  <Badge state={r.state} />
                </Link>
              ))
            ) : (
              <p>Completed and interrupted runs will appear here.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
