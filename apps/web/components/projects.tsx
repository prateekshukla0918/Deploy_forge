"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Plus,
  FolderGit2,
  GitBranch,
  Layers,
  ArrowUpRight,
  Search,
  CircleDashed,
  LoaderCircle,
} from "lucide-react";
import type { Project } from "@deployforge/shared";
import { api, message } from "@/lib/api";
import { buttonVariants, Button } from "./ui/button";
export function Resource<T>({
  path,
  children,
}: {
  path: string;
  children: (value: T) => React.ReactNode;
}) {
  const [value, set] = useState<T>(),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    api<T>(path)
      .then((data) => {
        if (active) set(data);
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
    };
  }, [path]);
  if (error)
    return (
      <div role="alert" className="panel space-y-4">
        <p>{error}</p>
        <Button onClick={() => location.reload()}>Retry</Button>
      </div>
    );
  return value === undefined ? (
    <p role="status" className="flex items-center gap-2">
      <LoaderCircle className="animate-spin" />
      Loading projects…
    </p>
  ) : (
    children(value)
  );
}
export function Status({ stage }: { stage?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs rounded-full border px-2.5 py-1 bg-white/5 text-neutral-300">
      <CircleDashed className="size-3!" />
      {stage ? stage.replaceAll("_", " ") : "Not deployed"}
    </span>
  );
}
const create = (
  <Link href="/projects/new" className={buttonVariants()}>
    <Plus />
    New project
  </Link>
);
export function Projects({ overview = false }) {
  const [query, search] = useState(""),
    [filter, select] = useState("");
  return (
    <>
      <header className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <small>WORKSPACE</small>
          <h1 className="mt-2">{overview ? "Overview" : "Projects"}</h1>
        </div>
        {create}
      </header>
      <Resource<Project[]> path="projects">
        {(projects) => {
          const frameworks = [...new Set(projects.map((p) => p.framework))];
          const repositories = new Set(
            projects.map((p) => p.repositoryUrl.toLowerCase()),
          );
          const visible = overview
            ? projects.slice(0, 6)
            : projects.filter(
                (p) =>
                  (!filter || p.framework === filter) &&
                  [p.name, p.repositoryUrl, p.description, p.branch]
                    .join(" ")
                    .toLowerCase()
                    .includes(query.trim().toLowerCase()),
              );
          return (
            <>
              {overview ? (
                <>
                  <div className="grid sm:grid-cols-3 gap-4">
                    {[FolderGit2, GitBranch, Layers].map((Icon, i) => (
                      <div key={i} className="panel">
                        <p className="flex gap-2 items-center text-sm">
                          <Icon className="text-primary" />
                          {["Projects", "Repositories", "Frameworks"][i]}
                        </p>
                        <div className="mt-3 text-3xl font-semibold">
                          {
                            [
                              projects.length,
                              repositories.size,
                              frameworks.length,
                            ][i]
                          }
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between items-center">
                    <h2>Recently updated</h2>
                    <Link href="/projects" className="text-sm text-primary">
                      View all →
                    </Link>
                  </div>
                </>
              ) : (
                <div className="flex gap-3 flex-wrap">
                  <div className="relative flex-1 min-w-48">
                    <Search className="absolute top-3.5 left-3 text-neutral-500" />
                    <input
                      className="pl-10"
                      aria-label="Search projects"
                      placeholder="Search projects…"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </div>
                  <select
                    className="w-auto max-w-full"
                    aria-label="Filter framework"
                    value={filter}
                    onChange={(e) => select(e.target.value)}
                  >
                    <option value="">All frameworks</option>
                    {frameworks.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </div>
              )}
              {!projects.length ? (
                <div className="panel text-center py-16! bg-[radial-gradient(ellipse_at_top,#291b14,transparent_66%)]">
                  <FolderGit2 className="mx-auto size-9! text-primary mb-4" />
                  <h2>No projects yet</h2>
                  <p className="my-3">
                    Create your first project or import a public repository from
                    GitHub.
                  </p>
                  <Link className="text-primary" href="/projects/new">
                    Add your first project →
                  </Link>
                </div>
              ) : !visible.length ? (
                <p>No matching projects. Try another search or framework.</p>
              ) : (
                <div className="grid lg:grid-cols-2 gap-4">
                  {visible.map((p) => (
                    <Link
                      key={p.id}
                      className="panel hover:border-orange-400/50 space-y-3"
                      href={"/projects/" + p.id}
                    >
                      <div className="flex justify-between gap-2">
                        <h2 className="truncate">{p.name}</h2>
                        <ArrowUpRight />
                      </div>
                      <p className="truncate text-sm">
                        {p.repositoryOwner}/{p.repositoryName}
                      </p>
                      <div className="flex gap-2 items-center flex-wrap text-sm text-neutral-400">
                        <GitBranch />
                        <span className="truncate">{p.branch}</span>·{" "}
                        <span className="truncate">{p.framework}</span>
                      </div>
                      <div className="border-t pt-4 flex flex-wrap gap-2 items-center justify-between">
                        <Status
                          stage={
                            p.deployments?.find((r) => r.role === "ACTIVE")
                              ?.condition ?? p.deployments?.[0]?.stage
                          }
                        />
                        <p className="text-xs">
                          Updated {new Date(p.updatedAt).toLocaleDateString()}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </>
          );
        }}
      </Resource>
    </>
  );
}
