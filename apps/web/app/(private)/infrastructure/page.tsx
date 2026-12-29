"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Boxes,
  Container,
  Layers,
  Activity,
  List,
  Workflow,
  RotateCcw,
  X,
  ArrowUpRight,
  Settings2,
  Play,
  Square,
  Network,
  RefreshCw,
} from "lucide-react";
import { api, message } from "@/lib/api";
import { Button, buttonVariants } from "@/components/ui/button";
import { Canvas, layout, type Item } from "@/components/topology";
import { Logs } from "@/components/deployments";
import type { InventoryView } from "@deployforge/shared";
type Project = {
  id: string;
  name: string;
  running: number;
  managed: boolean;
  stale: boolean;
};
const num = (value?: number, unit = "") =>
  value == null ? "—" : Number(value.toFixed(2)) + unit;
const mib = (bytes?: number) =>
  num(bytes === undefined ? undefined : bytes / 1048576, " MiB");
const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : "—";
function uptime(at: string | null, now: string | null) {
  if (!at || !now) return "—";
  const s = Math.max(0, Math.floor((Date.parse(now) - Date.parse(at)) / 1000));
  return (
    Math.floor(s / 3600) +
    "h " +
    (Math.floor(s / 60) % 60) +
    "m " +
    (s % 60) +
    "s"
  );
}
function Panel({
  view,
  item,
  close,
  reload,
}: {
  view: InventoryView;
  item: Item | null;
  close: () => void;
  reload: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, busy] = useState(false),
    [error, fail] = useState(""),
    [note, set] = useState(""),
    [logs, toggle] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const r = item?.release,
    c = r?.runtime,
    img = r?.image,
    s = view.snapshot!,
    m = r && view.metrics[r.id];
  const base = "projects/" + view.id + "/deployments";
  const blocked = pending || view.stale || s.releases.some((d) => d.action);
  const active = r?.role === "ACTIVE" && r.stage === "RUNNING";
  const run = async (action: string, body?: object) => {
    const label =
      action === "reboot"
        ? "Restart this container? The application will be briefly unavailable."
        : action === "stop"
          ? "Stop the active container? This removes its gateway route until it starts again."
          : action === "resize"
            ? "Build the same commit with these limits? Traffic moves only after validation."
            : "Start this release and route traffic to it after validation?";
    if (!r || !confirm(label)) return;
    busy(true);
    fail("");
    set("");
    try {
      await api(base + "/" + r.id + "/" + action, "POST", body);
      set("Request accepted. Watch the release status below.");
      reload();
    } catch (e) {
      fail(message(e));
    } finally {
      busy(false);
    }
  };
  const rows: { [key: string]: string | number | undefined } = {
    Project: view.name,
    Type: item?.type,
    Status: item?.status,
  };
  if (r) {
    Object.assign(rows, {
      Deployment: r.id,
      Commit: r.sha,
      Branch: r.branch,
      Phase: r.phase,
    });
    if (item?.image && img)
      Object.assign(rows, {
        Image: img.id,
        Tag: img.tag,
        Created: date(img.created),
        Size: mib(img.bytes),
      });
    else if (c)
      Object.assign(rows, {
        "Container name": c.name,
        "Container ID": c.id,
        Image: c.image,
        Created: date(c.created),
        Started: date(c.started),
        Uptime: uptime(c.started, view.observedAt),
        "Docker status": c.status,
        "Docker restarts": c.restarts,
        "App health": r.condition,
        "Health checked": date(r.checkedAt),
        "Docker health": c.dockerHealth ?? "No check configured",
        "CPU limit": num(c.cpu, " cores"),
        "Memory limit": c.memory + " MiB",
        "Last metric": date(m ? new Date(m.time).toISOString() : null),
        Networks: c.networks.join(", ") || "None observed",
        "Published ports": c.ports.join(", ") || "None observed",
      });
  } else if (item?.id === "gateway")
    Object.assign(rows, {
      "Stable URL": s.url,
      "Observed target": s.route ?? "No matching release",
    });
  else if (item?.type === "Docker network")
    Object.assign(rows, {
      Members:
        s.releases
          .filter((d) => d.runtime?.networks.includes(item.name))
          .map((d) => d.sha.slice(0, 9))
          .join(", ") || "No application members",
    });
  return (
    <dialog
      aria-label="Resource details"
      className="infra-modal"
      ref={ref}
      onCancel={close}
    >
      <div className="flex justify-between items-start mb-5 gap-3">
        <div className="min-w-0">
          <small>RESOURCE DETAILS</small>
          <h2 className="break-all">{item?.name ?? "Declared dependencies"}</h2>
        </div>
        <Button variant="outline" aria-label="Close details" onClick={close}>
          <X />
        </Button>
      </div>
      {view.stale && (
        <p className="error mb-3">Stale snapshot · {date(view.observedAt)}</p>
      )}
      {!item ? (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            const dependencies = new FormData(e.currentTarget).getAll(
              "dependencies",
            );
            try {
              await api(
                "projects/" + view.id + "/infrastructure/dependencies",
                "PUT",
                { dependencies },
              );
              reload();
              close();
            } catch (e) {
              fail(message(e));
            }
          }}
        >
          <p>
            Record the external services this project uses. Declarations do not
            provision services, configure credentials or verify connectivity.
          </p>
          {["PostgreSQL", "Redis", "MySQL", "MongoDB", "External API"].map(
            (n) => (
              <label className="flex! items-center" key={n}>
                <input
                  className="w-4!"
                  type="checkbox"
                  name="dependencies"
                  value={n}
                  defaultChecked={view.dependencies.includes(n)}
                />
                {n}
              </label>
            ),
          )}
          <Button>Save dependencies</Button>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : (
        <>
          {item.shared && (
            <p className="mb-4 text-sm">
              Read-only platform resource. Shared network membership does not
              establish application traffic.
            </p>
          )}
          {item.type === "Declared" && (
            <p>Declared by the owner. Connectivity is unverified.</p>
          )}
          {r && !item.image && (
            <>
              <div className="grid grid-cols-2 gap-3 mb-4">
                {[
                  ["CPU usage", num(m?.cpu, "%")],
                  ["Memory usage", mib(m?.memory)],
                ].map(([label, value]) => (
                  <div
                    className="border rounded-xl p-3 bg-zinc-900"
                    key={label}
                  >
                    <p className="text-xs">{label}</p>
                    <strong className="text-lg">{value}</strong>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 flex-wrap mb-4">
                {active && c && (
                  <>
                    <Button disabled={blocked} onClick={() => run("reboot")}>
                      <RotateCcw />
                      Restart
                    </Button>
                    <Button
                      variant="outline"
                      disabled={blocked}
                      onClick={() => run("stop")}
                    >
                      <Square />
                      Stop
                    </Button>
                  </>
                )}
                {r.stage === "STOPPED" && r.role === "RETIRED" && c && (
                  <Button disabled={blocked} onClick={() => run("restart")}>
                    <Play />
                    Start
                  </Button>
                )}
                {s.route === r.id && !view.stale && (
                  <a
                    href={s.url}
                    rel="noreferrer"
                    target="_blank"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Open application
                    <ArrowUpRight />
                  </a>
                )}
                <Button variant="outline" onClick={() => toggle(!logs)}>
                  {logs ? "Hide logs" : "Application logs"}
                </Button>
              </div>
              {logs && <Logs path={base + "/" + r.id} initial="app" />}
              {note && (
                <p role="status" className="text-sm text-primary">
                  {note}
                </p>
              )}
              {r.action && (
                <p className="text-primary">{r.action} in progress</p>
              )}
              {error || r.failure ? (
                <p role="alert" className="error">
                  {error || r.failure}
                </p>
              ) : null}
              {active && c && !view.labManaged && (
                <details className="my-4 rounded-xl border p-3">
                  <summary className="cursor-pointer">
                    CPU & memory limits
                  </summary>
                  <form
                    className="form mt-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void run("resize", {
                        cpu: Number(f.get("cpu")),
                        memory: Number(f.get("memory")),
                      });
                    }}
                  >
                    <p className="text-xs">
                      Changing limits creates a new deployment from this exact
                      commit and its saved environment. The active version
                      serves until promotion.
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <label>
                        CPU cores
                        <input
                          name="cpu"
                          type="number"
                          step="0.1"
                          min=".1"
                          max={Math.min(1, s.capacity.cpu)}
                          defaultValue={c.cpu}
                          required
                        />
                      </label>
                      <label>
                        Memory (MiB)
                        <input
                          name="memory"
                          type="number"
                          min={64}
                          max={Math.min(
                            512,
                            Math.floor(s.capacity.bytes / 1048576),
                          )}
                          defaultValue={c.memory}
                          required
                        />
                      </label>
                    </div>
                    <Button disabled={blocked}>Deploy new limits</Button>
                  </form>
                </details>
              )}
            </>
          )}
          {r && (
            <div className="flex gap-5 text-sm text-primary my-4">
              <Link href={"/" + base + "?release=" + r.id}>
                Deployment details ↗
              </Link>
              <Link href={"/observability?project=" + view.id}>
                Observability ↗
              </Link>
            </div>
          )}
          <dl className="divide-y divide-zinc-800">
            {Object.entries(rows).map(([k, v]) => (
              <div
                className="grid grid-cols-[115px_1fr] text-sm py-2.5 gap-2"
                key={k}
              >
                <dt className="text-zinc-400">{k}</dt>
                <dd className="break-all">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs mt-4">
            Worker snapshot · {date(view.observedAt)}. A dash indicates
            unavailable data.
          </p>
        </>
      )}
    </dialog>
  );
}
function Board({ project, total }: { project: Project; total: number | null }) {
  const [data, show] = useState<InventoryView>(),
    [error, fail] = useState(""),
    [list, setList] = useState(false),
    [selected, pick] = useState(""),
    [revision, reload] = useState(0);
  useEffect(() => {
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const value = await api<InventoryView>(
          "projects/" + project.id + "/infrastructure",
        );
        if (alive) {
          show(value);
          fail("");
        }
      } catch (e) {
        if (alive) fail(message(e));
      } finally {
        if (alive) timer = setTimeout(load, 2500);
      }
    }
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [project.id, revision]);
  if (!data?.snapshot)
    return (
      <p className="panel" role="status">
        {error || "Waiting for the worker’s first inventory snapshot…"}
      </p>
    );
  const snapshot = data.snapshot;
  const view = error ? { ...data, stale: true, metrics: {} } : data;
  const releases = snapshot.releases,
    containers = releases.filter((r) => r.runtime),
    running = containers.filter((r) => r.runtime!.status === "running");
  const cpu = running.map((r) => view.metrics[r.id]?.cpu),
    memory = running.map((r) => view.metrics[r.id]?.memory);
  const sum = (values: (number | undefined)[]) =>
    values.length && values.every((n) => n !== undefined)
      ? (values as number[]).reduce((a, b) => a + b, 0)
      : undefined;
  const networks = new Set(containers.flatMap((r) => r.runtime!.networks));
  if (snapshot.edge) networks.add("deployforge-edge");
  const item = layout(view).nodes.find((n) => n.id === selected)?.data;
  const unhealthy = releases.filter(
    (r) =>
      r.runtime?.status === "running" &&
      ["UNHEALTHY", "DEGRADED", "UNAVAILABLE"].includes(r.condition),
  ).length;
  const issues = Object.values(snapshot.services).filter((v) => !v).length;
  const stats = [
    [
      Boxes,
      "Applications",
      total === null
        ? "—"
        : total + Number(releases.some((r) => r.runtime || r.image)),
      total === null ? "Other inventory stale" : "Managed projects",
    ],
    [
      Container,
      "Containers",
      running.length + " running",
      containers.filter((r) =>
        ["exited", "created"].includes(r.runtime!.status),
      ).length +
        " stopped · " +
        (unhealthy + issues) +
        " unhealthy",
    ],
    [
      Layers,
      "Images",
      releases.filter((r) => r.image).length,
      networks.size + " networks",
    ],
    [Activity, "CPU / RAM", num(sum(cpu), "%"), mib(sum(memory)) + " used"],
  ] as const;
  return (
    <div className="grid gap-4">
      {!view.stale && !snapshot.services.prometheus && (
        <p className="text-sm text-orange-300">
          Prometheus unavailable · Docker inventory is still updating.
        </p>
      )}
      {view.stale && (
        <p role="alert" className="error">
          Stale inventory · Last known state from {date(view.observedAt)}.{" "}
          {error || "Worker updates unavailable."} Controls disabled.
        </p>
      )}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {stats.map(([Icon, title, value, detail]) => (
          <div
            key={title}
            className="rounded-xl border bg-[#141418] p-4 min-w-0"
          >
            <div className="flex items-center gap-2 text-sm text-zinc-400">
              <Icon className="text-primary" />
              {title}
            </div>
            <div className="text-xl font-semibold mt-2">{value}</div>
            <p className="text-xs">{detail}</p>
          </div>
        ))}
      </div>
      <section className="border rounded-2xl overflow-hidden bg-[#131316]">
        <div className="flex flex-wrap gap-3 items-center justify-between border-b px-4 py-3">
          <div className="flex gap-1 bg-black/40 rounded-lg p-1">
            {[
              ["Graph", Workflow],
              ["List", List],
            ].map(([title, Icon]) => (
              <button
                key={String(title)}
                aria-pressed={list === (title === "List")}
                className="rounded-md cursor-pointer flex items-center gap-2 text-sm px-3 py-1.5 aria-pressed:bg-zinc-800"
                onClick={() => setList(title === "List")}
              >
                <Icon />
                {String(title)}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 items-center text-xs text-zinc-400">
            <span>
              {releases.filter((r) => r.role === "ACTIVE").length} active ·{" "}
              {releases.filter((r) => r.role === "CANDIDATE").length} candidate
            </span>
            <button
              onClick={() => pick("dependencies")}
              className="flex gap-1.5 cursor-pointer hover:text-primary items-center"
            >
              <Settings2 />
              Dependencies
            </button>
          </div>
        </div>
        {!releases.length && (
          <div className="px-4 py-2 text-sm bg-zinc-900 text-zinc-400">
            No application resources yet.{" "}
            <Link
              className="text-primary"
              href={"/projects/" + view.id + "/deployments"}
            >
              View deployments →
            </Link>
          </div>
        )}
        <Canvas view={view} list={list} select={pick} />
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-zinc-400 border-t px-4 py-3">
          {[
            ["Traffic", "#49d7ac"],
            ["Network member", "#7fabff"],
            ["Image", "#bf9aff"],
            ["Declared", "#ff9759"],
          ].map(([t, col]) => (
            <span className="flex items-center gap-2" key={t}>
              <i
                className="w-5"
                style={{
                  borderTop:
                    "2px " +
                    (["Declared", "Network member"].includes(t)
                      ? "dashed"
                      : "solid") +
                    " " +
                    col,
                }}
              />
              {t}
            </span>
          ))}
          <button
            onClick={() => reload((v) => v + 1)}
            className="cursor-pointer ml-auto inline-flex items-center gap-1.5"
          >
            <RefreshCw className="size-3!" />
            {view.stale ? "Stale" : "Synced"}{" "}
            {new Date(view.observedAt!).toLocaleTimeString()}
          </button>
        </div>
      </section>
      <div className="text-xs flex justify-between gap-3 flex-wrap text-zinc-400">
        <span>
          Dedicated Colima VM · {snapshot.capacity.cpu} CPUs ·{" "}
          {(snapshot.capacity.bytes / 1073741824).toFixed(2)} GiB
        </span>
        <span>Platform services are read-only · — unavailable</span>
      </div>
      {item || selected === "dependencies" ? (
        <Panel
          key={selected}
          view={view}
          item={item ?? null}
          close={() => pick("")}
          reload={() => reload((v) => v + 1)}
        />
      ) : null}
    </div>
  );
}
export default function Infrastructure() {
  const params = useSearchParams(),
    [chosen, set] = useState(""),
    [projects, load] = useState<Project[]>(),
    [error, fail] = useState("");
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const list = await api<Project[]>("infrastructure");
        if (alive) {
          load(list);
          fail("");
        }
      } catch (e) {
        if (alive) fail(message(e));
      }
    };
    void poll();
    const t = setInterval(poll, 10000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const project =
    projects?.find((p) => p.id === (chosen || params.get("project"))) ??
    projects?.[0];
  return (
    <>
      <header className="flex justify-between gap-4 flex-wrap items-end">
        <div>
          <small className="flex items-center gap-2">
            <Network />
            COLIMA / DEPLOYFORGE
          </small>
          <h1 className="mt-2">Infrastructure</h1>
          <Link
            className="text-primary text-sm"
            href={"/cloud" + (project ? "?project=" + project.id : "")}
          >
            Open Terraform builder ↗
          </Link>
        </div>
        {project && (
          <select
            aria-label="Project"
            className="max-w-full sm:w-60!"
            value={project.id}
            onChange={(e) => set(e.target.value)}
          >
            {projects?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </header>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {project ? (
        <Board
          key={project.id}
          project={project}
          total={
            error || projects!.some((p) => p.id !== project.id && p.stale)
              ? null
              : projects!.filter((p) => p.id !== project.id && p.managed).length
          }
        />
      ) : (
        <p>
          {projects
            ? "Create a project to explore its infrastructure."
            : "Loading projects…"}
        </p>
      )}
    </>
  );
}
