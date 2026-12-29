"use client";
import { useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import type {
  StackIndex,
  StackConfig,
  StackDetail,
  StackChange,
  StackExecution,
} from "@deployforge/shared";
import {
  Cloud,
  Layers,
  Download,
  Plus,
  ShieldCheck,
  RefreshCw,
  Box,
  ScrollText,
  Code2,
  Network,
  GitCompareArrows,
} from "lucide-react";
import { api, message } from "@/lib/api";
import { Architecture } from "@/components/architecture";
import { useLab, stamp } from "@/components/lab";
import { Button, buttonVariants } from "@/components/ui/button";
const provider = (p: string) => (p === "aws" ? "AWS" : "Local Docker");
function Status({ value }: { value: string }) {
  const style = /FAILED|DRIFTED/.test(value)
    ? "bg-red-400/10 text-red-300"
    : /PROVISIONED|SUCCEEDED|VALIDATED/.test(value)
      ? "bg-emerald-400/10 text-emerald-300"
      : "bg-orange-400/10 text-orange-300";
  return (
    <span
      className={
        "inline-flex rounded-md px-2 py-1 text-xs font-medium " + style
      }
    >
      {value.replaceAll("_", " ")}
    </span>
  );
}
function Builder({
  index,
  stack,
  done,
}: {
  index: StackIndex;
  stack?: StackDetail;
  done: (id: string) => void;
}) {
  const q = useSearchParams();
  const [projectId, project] = useState(
    stack?.projectId ??
      index.projects.find((p) => p.id === q.get("project"))?.id ??
      index.projects[0]?.id,
  );
  const [c, set] = useState<StackConfig>(
      stack?.config ??
        (q.get("provider") === "aws"
          ? index.defaults.aws
          : index.defaults.local),
    ),
    [focus, pick] = useState(""),
    [error, fail] = useState(""),
    [busy, pending] = useState(false);
  const nodes = index.graphs[c.provider],
    aws = c.provider === "aws";
  const selected = nodes.find((n) => n.address === focus) ?? nodes[aws ? 0 : 2];
  const field = (
    k: keyof StackConfig,
    title: string,
    choices?: (string | number)[],
    min?: number,
    max?: number,
  ) => {
    const number = typeof c[k] === "number";
    const update = (value: string) =>
      set({ ...c, [k]: number ? Number(value) : value });
    return (
      <label key={k}>
        {title}
        {choices ? (
          <select value={c[k]} onChange={(e) => update(e.target.value)}>
            {choices.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        ) : (
          <input
            type={number ? "number" : "text"}
            min={min}
            max={max}
            value={c[k] ?? ""}
            required={k !== "inbound"}
            placeholder={k === "inbound" ? "Closed by default" : undefined}
            onChange={(e) => update(e.target.value)}
          />
        )}
      </label>
    );
  };
  const ports = field("port", "Application port", [8080, 3000, 8000, 8443]);
  const panels: Record<string, React.ReactNode> = {
    "docker_container.demo": (
      <>
        {ports}
        <div className="grid grid-cols-2 gap-3">
          {field("cpu", "CPU cores", [0.25, 0.5])}
          {field("memory", "Memory (MiB)", undefined, 64, 192)}
        </div>
        <p>Loopback only · Ephemeral host port</p>
      </>
    ),
    "docker_image.demo": (
      <p>
        Build the approved Node 22 Alpine image from its isolated context. Runs
        as the node user.
      </p>
    ),
    "docker_network.private": (
      <p>
        A dedicated bridge with a unique stack label keeps these resources
        separate from deployment containers.
      </p>
    ),
    "aws_vpc.main": (
      <>
        {field("vpc", "VPC CIDR")}
        <p>Private address space · /16 to /27</p>
      </>
    ),
    "aws_subnet.public": (
      <>
        {field("subnet", "Subnet CIDR")}
        <p>Must be smaller than the VPC and inside its range.</p>
      </>
    ),
    "aws_security_group.app": (
      <>
        {ports}
        {field("inbound", "Allowed source IPv4")}
        <p>
          Leave empty to block inbound traffic. A single source enables the
          application port and a public IPv4 address. No SSH rule.
        </p>
      </>
    ),
    "aws_instance.app": (
      <>
        {field("os", "Operating system", [
          "Amazon Linux 2023",
          "Amazon Linux 2023 Minimal",
        ])}
        {field("instance", "Instance type", ["t3.micro", "t3.small"])}
        {field("storage", "Encrypted storage (GiB)", undefined, 8, 30)}
      </>
    ),
    "aws_internet_gateway.main": (
      <p>
        The internet gateway attaches to the selected VPC. It grants no inbound
        permissions.
      </p>
    ),
    "aws_route_table.public": (
      <p>
        IPv4 default route 0.0.0.0/0 through the internet gateway. Security
        group rules control inbound access.
      </p>
    ),
    "aws_route_table_association.public": (
      <p>The public subnet uses this VPC’s internet route table.</p>
    ),
  };
  return (
    <form
      className="grid lg:grid-cols-[minmax(0,1fr)_330px] gap-4 items-start"
      onSubmit={async (e) => {
        e.preventDefault();
        pending(true);
        fail("");
        try {
          if (stack) {
            await api("cloud/" + stack.id, "PUT", {
              revision: stack.revision,
              config: c,
            });
            done(stack.id);
          } else {
            const s = await api<{ id: string }>("cloud", "POST", {
              projectId,
              config: c,
            });
            done(s.id);
          }
        } catch (e) {
          fail(message(e));
        } finally {
          pending(false);
        }
      }}
    >
      <div className="min-w-0 space-y-4">
        <div className="flex gap-2 flex-wrap">
          {(["local", "aws"] as const).map((k) => (
            <button
              type="button"
              key={k}
              disabled={!!stack}
              aria-pressed={c.provider === k}
              onClick={() => {
                set(index.defaults[k]);
                pick("");
                fail("");
              }}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 border cursor-pointer disabled:cursor-default text-sm text-zinc-400 aria-pressed:border-primary aria-pressed:text-primary aria-pressed:bg-primary/10"
            >
              {k === "local" ? <Box /> : <Cloud />}
              {provider(k)}
            </button>
          ))}
        </div>
        <Architecture
          nodes={nodes}
          config={c}
          selected={selected.address}
          onPick={pick}
        />
        <p className="text-xs">
          Select a resource to edit its settings. Drag to arrange the diagram.
          Connections follow the approved template.
        </p>
      </div>
      <div className="panel grid gap-4 text-sm min-w-0">
        <small>Stack settings</small>
        {!stack && (
          <label>
            Project
            <select value={projectId} onChange={(e) => project(e.target.value)}>
              {index.projects.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {field("name", "Infrastructure name")}
        {aws &&
          field("region", "AWS region", [
            "ap-south-1",
            "us-east-1",
            "us-west-2",
            "eu-west-1",
          ])}
        <div className="border-t pt-4 grid gap-4">
          <h2>{selected.title}</h2>
          {panels[selected.address]}
        </div>
        {aws && (
          <p className="text-xs text-orange-300">
            AWS compute, storage and public IPv4 may incur charges. Separate
            cost approval is required before provisioning.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || stack?.busy}>
          {stack ? "Save revision" : "Create stack"}
        </Button>
      </div>
    </form>
  );
}
function Changes({ data }: { data: StackChange[] }) {
  return (
    <div className="divide-y">
      {data.map((row) => (
        <details
          className="py-3 text-sm"
          key={row.address}
          open={row.action === "update" || row.action === "replace"}
        >
          <summary className="cursor-pointer break-all">
            <span className="inline-block w-20 text-primary">{row.action}</span>
            <code>{row.address}</code>
          </summary>
          {row.diff.map((d) => (
            <div
              key={d.field}
              className="mt-2 grid sm:grid-cols-[140px_1fr] gap-1 text-xs font-mono break-all text-zinc-400"
            >
              <div>{d.field}</div>
              <div>
                {d.before} → <span className="text-emerald-300">{d.after}</span>
              </div>
            </div>
          ))}
          {!row.diff.length && (
            <p className="mt-2 text-xs">
              No public attribute values in this change.
            </p>
          )}
        </details>
      ))}
    </div>
  );
}
function Preview({ stack: s }: { stack: StackDetail }) {
  const [file, select] = useState("main.tf");
  return (
    <section className="panel space-y-4">
      <div className="flex gap-3 flex-wrap items-center justify-between">
        <h2>Generated Terraform · r{s.revision}</h2>
        <a
          className={buttonVariants({ variant: "outline" })}
          download
          href={"/api/cloud/" + s.id + "/files"}
        >
          <Download />
          Download ZIP
        </a>
      </div>
      <div className="flex gap-2 flex-wrap">
        {Object.keys(s.files).map((k) => (
          <button
            key={k}
            aria-pressed={file === k}
            className="text-xs bg-zinc-900 text-zinc-300 rounded-md px-3 py-2 cursor-pointer aria-pressed:text-primary aria-pressed:bg-primary/10"
            onClick={() => select(k)}
          >
            {k}
          </button>
        ))}
      </div>
      <pre className="bg-[#0b0c10] border rounded-xl p-4 text-xs leading-6 overflow-auto max-h-[540px] text-sky-100">
        <code>{s.files[file]}</code>
      </pre>
      <p className="text-xs">
        Only template files are included. State, credentials and binary plans
        stay outside the archive.
      </p>
    </section>
  );
}
function RunLog({ run: r }: { run: StackExecution }) {
  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap gap-3 items-center">
        <Status value={r.status} />
        <span className="text-sm">
          {r.operation} · r{r.revision} · {stamp(r.createdAt)}
        </span>
      </div>
      <pre className="bg-black/40 p-4 rounded-lg text-xs whitespace-pre-wrap break-all leading-6 font-mono text-zinc-300">
        {r.logs.join("\n") || "Waiting for the Terraform worker…"}
      </pre>
    </div>
  );
}
function Workspace({
  index,
  id,
  refresh,
  back,
}: {
  index: StackIndex;
  id: string;
  refresh: () => void;
  back: () => void;
}) {
  const { data: s, error, reload } = useLab<StackDetail>("cloud/" + id, 2000);
  const [tab, open] = useState("Architecture"),
    [pending, set] = useState(false),
    [failure, fail] = useState("");
  if (!s) return <p>{error || "Loading stack…"}</p>;
  const base = "cloud/" + s.id,
    latest = s.runs[0],
    plan = s.runs.find((r) => r.id === s.readyPlan);
  const aws = s.provider === "aws",
    blocked = s.busy || pending,
    locked = aws && !s.awsEnabled;
  const teardown = plan?.operation === "destroy-plan",
    expired = s.expired;
  const valid = s.runs.some(
    (r) => r.revision === s.revision && r.status === "SUCCEEDED",
  );
  const history = s.runs.some((r) => r.operation === "apply");
  const run = async (operation: string) => {
    const write = ["apply", "destroy"].includes(operation);
    if (
      write &&
      !confirm(
        (teardown
          ? "Destroy all managed resources for "
          : "Apply reviewed changes to ") +
          s.name +
          " · r" +
          s.revision +
          "? Plan " +
          plan?.id +
          (aws ? " AWS charges can apply." : ""),
      )
    )
      return;
    set(true);
    fail("");
    try {
      await api(base + "/runs", "POST", {
        revision: s.revision,
        operation,
        ...(write ? { planId: plan?.id, confirm: true } : {}),
      });
      reload();
      refresh();
      open("Plan");
    } catch (e) {
      fail(message(e));
    } finally {
      set(false);
    }
  };
  const panel = plan ?? latest;
  return (
    <div className="space-y-5">
      <section className="panel space-y-4">
        <div className="flex flex-wrap gap-3 justify-between items-center">
          <div>
            <small>
              {provider(s.provider)} / {s.project.name}
            </small>
            <h2 className="mt-1 break-all">
              {s.name} · r{s.revision}
            </h2>
          </div>
          <Status value={s.status} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={blocked}
            variant="outline"
            onClick={() => run("validate")}
          >
            <ShieldCheck />
            Validate
          </Button>
          <Button disabled={blocked || locked} onClick={() => run("plan")}>
            Generate plan
          </Button>
          <Button
            disabled={blocked || locked || !s.recorded.length}
            variant="outline"
            onClick={() => run("refresh")}
          >
            <RefreshCw />
            Check drift
          </Button>
          <Button
            disabled={blocked || locked || !s.recorded.length}
            variant="outline"
            onClick={() => run("destroy-plan")}
          >
            Plan destroy
          </Button>
        </div>
        {aws && (
          <p className="text-sm text-orange-300">
            {locked
              ? "AWS planning disabled · No approved account and region for this project."
              : "AWS planning enabled for the approved account and region."}{" "}
            Compute, storage and public IPv4 may incur charges. Separate cost
            approval is required for each cloud write.
          </p>
        )}
        <p className="text-xs">
          {valid ? "Configuration validated" : "Validation pending"} ·{" "}
          {s.recorded.length} resources in saved state ·{" "}
          {s.provider === "local" ? "Dedicated Colima VM" : s.config.region}
        </p>
        {s.busy && (
          <p role="status" className="text-sm text-primary animate-pulse">
            Terraform · {latest?.operation} ·{" "}
            {latest?.logs.at(-1)?.slice(25) ?? "Queued"}
          </p>
        )}
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
      </section>
      <div className="flex flex-wrap gap-2 border-b pb-3">
        {[
          ["Architecture", Network],
          ["Terraform", Code2],
          ["Plan", GitCompareArrows],
          ["Resources", Layers],
          ["History", ScrollText],
        ].map(([name, Icon]) => (
          <button
            key={String(name)}
            aria-pressed={tab === name}
            onClick={() => open(String(name))}
            className="flex items-center gap-2 py-2 px-3 rounded-lg text-sm cursor-pointer aria-pressed:bg-primary/10 aria-pressed:text-primary"
          >
            <Icon />
            {String(name)}
          </button>
        ))}
      </div>
      {tab === "Architecture" && (
        <Builder
          key={s.revision}
          index={index}
          stack={s}
          done={() => {
            reload();
            refresh();
            open("Terraform");
          }}
        />
      )}
      {tab === "Terraform" && <Preview stack={s} />}
      {tab === "Plan" && (
        <section className="panel space-y-5">
          {!panel ? (
            <p>
              Validate this revision or generate a plan to inspect its proposed
              changes.
            </p>
          ) : (
            <>
              {panel.status === "SUCCEEDED" &&
                ["plan", "destroy-plan", "refresh"].includes(
                  panel.operation,
                ) && (
                  <>
                    <div className="flex flex-wrap gap-2 justify-between">
                      <h2>
                        {panel.operation === "refresh"
                          ? "Drift check"
                          : panel.operation === "destroy-plan"
                            ? "Destroy plan"
                            : "Change plan"}{" "}
                        · r{panel.revision}
                      </h2>
                      <span className="text-xs text-zinc-400 break-all">
                        {panel.id}
                      </span>
                    </div>
                    {panel.operation !== "refresh" && (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {["create", "update", "replace", "destroy"].map(
                            (a, i) => (
                              <div
                                key={a}
                                className="rounded-xl border bg-white/3 p-4"
                              >
                                <p className="text-sm capitalize">{a}</p>
                                <strong
                                  className="text-2xl"
                                  style={{
                                    color: [
                                      "#52dcb5",
                                      "#89bbff",
                                      "#ffb36e",
                                      "#fc8b8b",
                                    ][i],
                                  }}
                                >
                                  {
                                    panel.summary.filter((c) => c.action === a)
                                      .length
                                  }
                                </strong>
                              </div>
                            ),
                          )}
                        </div>
                        <Changes data={panel.summary} />
                      </>
                    )}
                    <h3 className="text-sm">
                      Observed drift · {panel.drift.length}
                    </h3>
                    <Changes data={panel.drift} />
                    {plan &&
                      !blocked &&
                      (expired ? (
                        <p className="error">
                          Plan expired. Generate another plan.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          <p className="text-sm">
                            Expires {stamp(s.expiresAt)}. Review all actions
                            before approving this exact plan.
                          </p>
                          {!plan.reviewedAt ? (
                            <Button
                              onClick={async () => {
                                try {
                                  await api(base + "/review", "POST", {
                                    planId: plan.id,
                                  });
                                  reload();
                                } catch (e) {
                                  fail(message(e));
                                }
                              }}
                            >
                              Mark plan reviewed
                            </Button>
                          ) : (
                            <>
                              <p className="text-sm text-emerald-300">
                                Reviewed · {stamp(plan.reviewedAt)}
                              </p>
                              <Button
                                disabled={!s.approved}
                                variant={teardown ? "destructive" : "default"}
                                onClick={() =>
                                  run(teardown ? "destroy" : "apply")
                                }
                              >
                                {teardown
                                  ? "Destroy stack"
                                  : "Apply reviewed plan"}
                              </Button>
                              {!s.approved && (
                                <p className="error">
                                  Waiting for separate operator cost approval.
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      ))}
                  </>
                )}
              <RunLog run={panel} />
              {s.status === "PROVISIONED" && (
                <Button onClick={() => open("Resources")}>
                  View resources
                </Button>
              )}
            </>
          )}
        </section>
      )}
      {tab === "Resources" && (
        <section className="panel space-y-4">
          <h2>Managed resource inventory</h2>
          <p className="text-sm">
            Last saved Terraform state. Check drift to compare it with the
            provider.
          </p>
          {s.recorded.map((r) => (
            <div className="pt-3 border-t" key={r.address}>
              <strong className="text-sm">{r.address}</strong>
              <p className="break-all font-mono text-xs">{r.id}</p>
            </div>
          ))}
          {!s.recorded.length && <p>No resources in state.</p>}
          <h2>Outputs</h2>
          {Object.entries(s.outputs).map(([k, v]) => (
            <div className="text-sm break-all" key={k}>
              <p>{k}</p>
              {k === "application_url" &&
              /^http:\/\/127\.0\.0\.1:\d+$/.test(v) ? (
                <a
                  className="text-primary"
                  href={v}
                  target="_blank"
                  rel="noreferrer"
                >
                  {v} ↗
                </a>
              ) : (
                <code>{v}</code>
              )}
            </div>
          ))}
        </section>
      )}
      {tab === "History" && (
        <section className="panel space-y-4">
          <h2>Execution history</h2>
          {s.runs.map((r) => (
            <details className="border-t pt-4" key={r.id}>
              <summary className="cursor-pointer text-sm mb-3">
                {r.operation} · r{r.revision} · {stamp(r.createdAt)} ·{" "}
                {r.status}
              </summary>
              <RunLog run={r} />
              <Changes data={r.summary} />
              <Changes data={r.drift} />
              {r.reviewedAt && <p>Reviewed {stamp(r.reviewedAt)}</p>}
            </details>
          ))}
          {!s.recorded.length &&
            !s.busy &&
            (!history || s.status === "DESTROYED") && (
              <Button
                variant="outline"
                onClick={async () => {
                  if (
                    !confirm(
                      "Permanently remove this empty stack and its execution history?",
                    )
                  )
                    return;
                  try {
                    await api(base, "DELETE");
                    back();
                  } catch (e) {
                    fail(message(e));
                  }
                }}
              >
                Remove stack history
              </Button>
            )}
        </section>
      )}
    </div>
  );
}
export default function CloudPage() {
  const { data: d, error, reload } = useLab<StackIndex>("cloud", 7000);
  const params = useSearchParams(),
    router = useRouter(),
    id = params.get("stack"),
    create = params.get("new") || params.get("project");
  return (
    <>
      <header className="flex flex-wrap gap-4 items-end justify-between">
        <div>
          <small className="flex gap-2 items-center">
            <Cloud /> TERRAFORM /{" "}
            {id ? "STACK" : create ? "BUILDER" : "WORKSPACE"}
          </small>
          <h1 className="mt-2">Cloud Infrastructure</h1>
        </div>
        {id || create ? (
          <Link className="text-primary text-sm" href="/cloud">
            ← All stacks
          </Link>
        ) : (
          <Button
            disabled={!d?.projects.length}
            onClick={() => router.push("/cloud?new=1")}
          >
            <Plus />
            New stack
          </Button>
        )}
      </header>
      {!d ? (
        <p>{error || "Loading infrastructure stacks…"}</p>
      ) : id ? (
        <Workspace
          key={id}
          index={d}
          id={id}
          refresh={reload}
          back={() => {
            reload();
            router.push("/cloud");
          }}
        />
      ) : !d.projects.length ? (
        <div className="panel">
          <p>
            Create a standard project to own your first infrastructure stack.
          </p>
          <Link className="text-primary" href="/projects/new">
            Create project ↗
          </Link>
        </div>
      ) : create ? (
        <Builder
          index={d}
          done={(key) => {
            reload();
            router.push("/cloud?stack=" + key);
          }}
        />
      ) : (
        <>
          <div className="grid sm:grid-cols-2 gap-4">
            {(["local", "aws"] as const).map((k) => (
              <Link
                href={"/cloud?new=1&provider=" + k}
                className="panel space-y-3 hover:border-primary"
                key={k}
              >
                <small>
                  {k === "local" ? "LOCAL / COLIMA" : "CLOUD / AWS"}
                </small>
                <h2>{k === "local" ? "Docker sandbox" : "EC2 web tier"}</h2>
                <p className="text-sm">
                  {k === "local"
                    ? "Dedicated bridge, image and resource-limited container."
                    : "VPC, public subnet, gateway, routes, security group and one EC2 instance. Cloud writes require separate approval."}
                </p>
              </Link>
            ))}
          </div>
          <section className="panel space-y-3">
            <h2>Stacks · {d.stacks.length}</h2>
            {d.stacks.length ? (
              d.stacks.map((s) => (
                <Link
                  key={s.id}
                  className="flex justify-between gap-3 flex-wrap border-t pt-4"
                  href={"/cloud?stack=" + s.id}
                >
                  <div>
                    <strong>{s.name}</strong>
                    <p className="text-sm">
                      {provider(s.provider)} ·{" "}
                      {d.projects.find((p) => p.id === s.projectId)?.name} · r
                      {s.revision}
                    </p>
                  </div>
                  <Status value={s.status} />
                </Link>
              ))
            ) : (
              <p>No stacks yet. Choose a template to start building.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
