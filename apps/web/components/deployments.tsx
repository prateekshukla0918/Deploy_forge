"use client";
import { useState, useRef, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Rocket, Terminal, ExternalLink, Download } from "lucide-react";
import type { Project } from "@deployforge/shared";
import { api, message } from "@/lib/api";
import { Button, buttonVariants } from "./ui/button";
import { Status } from "./projects";
type Run = {
  id: string;
  stage: string;
  role: string;
  phase: string;
  condition: string;
  checkedAt: string | null;
  verifiedAt: string | null;
  promotedAt: string | null;
  rollback: string | null;
  reason: string | null;
  recoveryMs: number | null;
  successes: number;
  failures: number;
  originalImage: string | null;
  originalContainer: string | null;
  events: {
    id: number;
    time: string;
    kind: string;
    detail: string;
    duration: number | null;
  }[];
  sha: string;
  branch: string;
  trigger: string;
  createdAt: string;
  action: string | null;
  failure: string | null;
  health: string | null;
  url: string | null;
  container: string | null;
  image: string | null;
  cancelled: boolean;
  repository: string;
  config: Record<string, string | number>;
};
type Line = {
  id: number;
  time: string;
  message: string;
  source: string;
  level: string;
};
export function Logs({
  path,
  initial = "",
}: {
  path: string;
  initial?: string;
}) {
  const [logs, append] = useState<Line[]>([]),
    [query, search] = useState(""),
    [filter, select] = useState(initial),
    [follow, toggle] = useState(true),
    [state, status] = useState("Connecting");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stream = new EventSource("/api/" + path + "/logs");
    stream.onopen = () => status("Live");
    stream.onmessage = (e) => {
      const line = JSON.parse(e.data);
      append((old) => [...old, line].slice(-1000));
    };
    stream.onerror = () =>
      status(stream.readyState === 2 ? "Disconnected" : "Reconnecting…");
    return () => stream.close();
  }, [path]);
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [follow, logs, filter, query]);
  const filtered = logs.filter(
    (l) =>
      (!filter || filter === l.source || filter === l.level) &&
      l.message.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="rounded-xl border bg-black overflow-hidden">
      <div className="flex items-center gap-3 p-4 border-b flex-wrap">
        <Terminal className="text-primary" />
        <h2>Live logs</h2>
        <span className="text-xs text-neutral-400">{state}</span>
        <a
          href={"/api/" + path + "/logs?download=1"}
          className="ml-auto flex items-center gap-2 text-sm"
        >
          <Download /> Download
        </a>
      </div>
      <div className="flex flex-wrap items-center gap-3 p-3 text-sm">
        <input
          type="search"
          className="flex-1 min-w-32"
          placeholder="Search logs"
          aria-label="Search logs"
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Filter logs"
          value={filter}
          className="w-auto"
          onChange={(e) => select(e.target.value)}
        >
          <option value="">All output</option>
          {["git", "build", "engine", "health", "app", "nginx", "error"].map(
            (f) => (
              <option key={f}>{f}</option>
            ),
          )}
        </select>
        <label className="flex! items-center">
          <input
            type="checkbox"
            checked={follow}
            onChange={() => toggle(!follow)}
          />
          Auto-scroll
        </label>
      </div>
      <div
        ref={box}
        tabIndex={0}
        className="h-72 overflow-auto p-4 font-mono text-xs leading-6 whitespace-pre-wrap break-all"
      >
        {!logs.length && <p>Waiting for output…</p>}
        {logs.length > 0 && filtered.length === 0 && (
          <p>No matching log lines.</p>
        )}
        {filtered.map((l) => (
          <div key={l.id}>
            <span className="text-neutral-500">
              {new Date(l.time).toLocaleTimeString()}{" "}
            </span>
            <span className="text-primary">{l.source} </span>
            <span className={l.level === "error" ? "text-red-400" : ""}>
              {l.message}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
const fields = [
  ["port", "Container port", 8080],
  ["path", "Health path", "/health"],
  ["cpu", "CPU cores", 0.5],
  ["memory", "Memory (MiB)", 128],
  ["build", "Build timeout (s)", 180],
  ["startup", "Startup timeout (s)", 30],
  ["grace", "Startup grace (s)", 0],
  ["interval", "Check interval (s)", 3],
  ["timeout", "Request timeout (ms)", 1200],
  ["successes", "Readiness successes", 2],
  ["failures", "Failure threshold", 3],
  ["stabilize", "Stabilization (s)", 6],
] as const;
export function Deployments({ project: p }: { project: Project }) {
  const base = "projects/" + p.id + "/deployments";
  const [rows, set] = useState<Run[]>(),
    [selected, pick] = useState(useSearchParams().get("release") ?? ""),
    [form, show] = useState(false),
    [error, fail] = useState(""),
    [offline, setOffline] = useState(""),
    [busy, wait] = useState(false),
    [branch, ref] = useState(p.branch),
    [sha, commit] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await api<Run[]>(base);
        if (active) {
          set(data);
          setOffline("");
        }
      } catch (e) {
        if (active) setOffline(message(e));
      }
    }
    load();
    const timer = setInterval(load, 1600);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [base]);
  const d = rows?.find((r) => r.id === selected) ?? rows?.[0];
  const active = rows?.find((r) => r.role === "ACTIVE");
  const candidate = rows?.find((r) => r.role === "CANDIDATE");
  const previous = rows?.find((r) => r.role === "PREVIOUS");
  const events = rows
    ?.flatMap((r) => r.events.map((e) => ({ ...e, sha: r.sha.slice(0, 8) })))
    .sort((a, b) => b.id - a.id);
  async function act(action: string, body?: object) {
    wait(true);
    fail("");
    try {
      const result = await api<Run>(base + action, "POST", body);
      if (action === "/resolve") {
        commit(result.sha);
        return;
      }
      if (result) {
        pick(result.id);
        show(false);
      }
      set(await api<Run[]>(base));
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Link href={"/projects/" + p.id} className="text-primary break-all">
        ← {p.name}
      </Link>
      <header className="flex gap-4 flex-wrap justify-between items-center mt-5">
        <h1>Deployments</h1>
        {p.labApprovedAt ? (
          <Link href="/resilience" className="text-primary">
            Operator-managed releases · Resilience Lab →
          </Link>
        ) : (
          <Button onClick={() => show(!form)}>
            <Rocket />
            {form ? "Close configuration" : "New deployment"}
          </Button>
        )}
      </header>
      {rows && rows.length > 0 && (
        <section className="panel space-y-4">
          <div className="flex justify-between gap-3 flex-wrap items-center">
            <div className="min-w-0">
              <small>TRAFFIC ROUTING</small>
              <p className="text-sm break-all">http://{p.id}.localhost:18080</p>
            </div>
            {active?.url && active.condition !== "UNAVAILABLE" && (
              <a
                className={buttonVariants()}
                href={active.url}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink />
                Open application
              </a>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ["Active", active],
                ["Candidate", candidate],
                ["Previous", previous],
              ] as const
            ).map(([title, r], i) => (
              <button
                key={title}
                disabled={!r}
                onClick={() => pick(r!.id)}
                className={
                  "text-left p-4 rounded-xl border min-w-0 space-y-2 " +
                  (i === 0
                    ? "bg-blue-400/5 border-blue-400/30"
                    : i === 1
                      ? "bg-emerald-400/5 border-emerald-400/30"
                      : "bg-white/5")
                }
              >
                <span className="text-sm font-medium">{title}</span>
                {r ? (
                  <>
                    <code className="block truncate">
                      {r.sha.slice(0, 10)} · {r.branch}
                    </code>
                    <p className="text-xs">{r.phase}</p>
                    <p
                      className={
                        "text-xs " +
                        (r.condition === "HEALTHY"
                          ? "text-emerald-400"
                          : "text-orange-300")
                      }
                    >
                      {r.phase === "STANDBY"
                        ? "Last healthy release"
                        : r.condition}
                    </p>
                  </>
                ) : (
                  <p className="text-sm">None</p>
                )}
              </button>
            ))}
          </div>
          <p className="text-xs">
            {active?.verifiedAt
              ? "Gateway last verified " +
                new Date(active.verifiedAt).toLocaleString()
              : "No verified active route"}{" "}
            {active?.checkedAt &&
              " · Last check " +
                new Date(active.checkedAt).toLocaleTimeString() +
                " · " +
                active.health}
          </p>
          {rows
            .filter((r) => r.rollback)
            .map((r) => (
              <p role="status" key={r.id} className="text-sm break-words">
                Rollback {r.rollback} · {r.sha.slice(0, 8)} · {r.reason}
                {r.recoveryMs != null && " · " + r.recoveryMs + " ms"}
              </p>
            ))}
          {!p.labApprovedAt &&
            previous?.image &&
            previous.stage === "STOPPED" && (
              <Button
                variant="outline"
                disabled={busy || rows.some((r) => !!r.action)}
                onClick={() => {
                  if (
                    confirm(
                      "Restore " +
                        previous.sha +
                        "? This changes application traffic only. Database migrations will not be reversed.",
                    )
                  )
                    act("/" + previous.id + "/rollback");
                }}
              >
                Roll back to {previous.sha.slice(0, 8)}
              </Button>
            )}
        </section>
      )}
      {form && (
        <form
          className="panel form"
          onSubmit={(e) => {
            e.preventDefault();
            const values = Object.fromEntries(new FormData(e.currentTarget));
            const config = Object.fromEntries(
              fields.map(([k]) => [
                k,
                k === "path" ? values[k] : Number(values[k]),
              ]),
            );
            const lines = String(values.variables).split("\n").filter(Boolean);
            if (lines.some((l) => !l.includes("="))) {
              fail("Use NAME=value, one per line.");
              return;
            }
            const env = Object.fromEntries(
              lines.map((l) => [
                l.slice(0, l.indexOf("=")),
                l.slice(l.indexOf("=") + 1),
              ]),
            );
            act("", { branch, sha: sha || undefined, env, config });
          }}
        >
          <h2>
            {p.repositoryOwner}/{p.repositoryName}
          </h2>
          <p>
            Only approved repository branches can run. Use a root Dockerfile.
          </p>
          <div className="grid md:grid-cols-2 gap-4">
            <label>
              Branch
              <input
                required
                value={branch}
                onChange={(e) => {
                  ref(e.target.value);
                  commit("");
                }}
              />
            </label>
            <label>
              Commit SHA
              <input
                placeholder="Latest on branch"
                value={sha}
                onChange={(e) => commit(e.target.value)}
              />
            </label>
          </div>
          <Button
            type="button"
            className="justify-self-start"
            variant="outline"
            disabled={busy}
            onClick={() => act("/resolve", { branch })}
          >
            Resolve latest commit
          </Button>
          <div className="grid sm:grid-cols-3 gap-4">
            {fields.map(([k, title, value]) => (
              <label key={k}>
                {title}
                <input
                  required
                  type={k === "path" ? "text" : "number"}
                  step={k === "cpu" ? 0.1 : undefined}
                  name={k}
                  defaultValue={d?.config[k] ?? value}
                />
              </label>
            ))}
          </div>
          <label>
            Runtime variables · one NAME=value per line
            <textarea
              name="variables"
              autoComplete="off"
              spellCheck={false}
              placeholder="NODE_ENV=production"
            />
          </label>
          <p className="text-xs">
            Each new deployment replaces the variable set. Values are encrypted
            and cannot be read back.
          </p>
          <Button disabled={busy || rows?.some((r) => !!r.action)}>
            Deploy
          </Button>
        </form>
      )}
      {(error || offline) && (
        <p className="error" role="alert">
          {error || offline}
        </p>
      )}
      {!rows && !offline && <p>Loading history…</p>}
      {rows?.length === 0 && (
        <p className="panel">
          No deployments yet. Configure your first build above.
        </p>
      )}
      {d && (
        <>
          <section className="panel space-y-4">
            <div className="flex flex-wrap gap-3 items-center">
              <Status stage={d.stage} />
              <span>
                {d.phase} · {d.condition}
              </span>
              <code>{d.sha.slice(0, 10)}</code>
              <span className="break-all">{d.branch}</span>
              <span className="text-neutral-400">{d.health}</span>
            </div>
            {d.action && (
              <p role="status">
                {d.cancelled
                  ? "Cancellation requested"
                  : d.stage === "QUEUED"
                    ? "Queued · waiting for worker"
                    : d.action + " in progress"}
              </p>
            )}
            {d.failure && <p className="error">{d.failure}</p>}
            <details className="text-sm break-all text-neutral-400">
              <summary className="cursor-pointer">Deployment details</summary>
              <p>
                {d.id} · {d.repository}
              </p>
              <p>Commit {d.sha}</p>
              <p>Image {d.image || d.originalImage || "—"}</p>
              <p>Container {d.container || d.originalContainer || "—"}</p>
              {fields.map(([k, title]) => (
                <p key={k}>
                  {title} · {d.config[k]}
                </p>
              ))}
            </details>
            <div className="flex flex-wrap gap-3">
              {(!p.labApprovedAt &&
              d.action === "build" &&
              d.role === "CANDIDATE" &&
              d.phase !== "SWITCHING" &&
              !d.cancelled
                ? ["cancel"]
                : d.action || rows?.some((r) => r.action)
                  ? []
                  : d.stage === "RUNNING"
                    ? ["stop"]
                    : [
                        ...(!p.labApprovedAt && d.stage === "FAILED"
                          ? ["retry"]
                          : []),
                        ...(d.stage === "STOPPED" &&
                        d.role === "RETIRED" &&
                        d.container
                          ? ["restart"]
                          : []),
                        ...(d.container || d.image ? ["remove"] : []),
                      ]
              ).map((a) => (
                <Button
                  disabled={busy}
                  variant="outline"
                  key={a}
                  onClick={() => {
                    if (
                      a === "stop" &&
                      !confirm(
                        "Stop the application? Its gateway route will be removed until it starts again.",
                      )
                    )
                      return;
                    if (
                      a !== "remove" ||
                      confirm(
                        "Remove this container and image? History will remain.",
                      )
                    )
                      act("/" + d.id + "/" + a);
                  }}
                >
                  {a[0].toUpperCase() + a.slice(1)}
                </Button>
              ))}
            </div>
          </section>
          <Logs key={d.id} path={base + "/" + d.id} />
          <section className="panel space-y-3">
            <h2>Release & health timeline</h2>
            <div className="max-h-72 overflow-y-auto divide-y">
              {events?.map((e) => (
                <div key={e.id} className="text-sm py-3 break-all">
                  <span className="text-neutral-500">
                    {new Date(e.time).toLocaleString()} · {e.sha}
                  </span>{" "}
                  <strong>{e.kind}</strong>
                  <p>
                    {e.detail}{" "}
                    {e.duration != null && " · " + e.duration + " ms"}
                  </p>
                </div>
              ))}
            </div>
          </section>
          <h2>Deployment history</h2>
          <div className="grid gap-2">
            {rows?.map((r) => (
              <button
                key={r.id}
                aria-pressed={d.id === r.id}
                onClick={() => pick(r.id)}
                className="cursor-pointer border rounded-xl p-4 flex items-center gap-3 flex-wrap aria-pressed:border-orange-400/60"
              >
                <Status stage={r.phase} />
                <code>{r.sha.slice(0, 10)}</code>
                <span className="break-all">{r.branch}</span>
                <span className="text-sm text-neutral-400 ml-auto">
                  {r.trigger} · {new Date(r.createdAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
