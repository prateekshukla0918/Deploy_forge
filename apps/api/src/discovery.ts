// Worker only. Never persist or return raw Docker payloads.
import { db, label, name } from "./runtime";
import { dockerGet, read } from "./docker-read";
import { probe, stable } from "./gateway";
import { jobs } from "./engine";
import type { Topology, ContainerView } from "@deployforge/shared";
type Container = {
  Id: string;
  Names: string[];
  Labels: Record<string, string>;
  State: string;
};
type Details = {
  Id: string;
  Name: string;
  Image: string;
  Created: string;
  State: {
    Status: string;
    StartedAt: string;
    Running: boolean;
    Health?: { Status: string };
  };
  RestartCount: number;
  HostConfig: { NanoCpus: number; Memory: number };
  NetworkSettings: {
    Networks: Record<string, unknown>;
    Ports: Record<string, { HostIp: string; HostPort: string }[] | null>;
  };
};
type Image = {
  Id: string;
  RepoTags: string[];
  Labels: Record<string, string>;
  Created: number;
  Size: number;
};
const scoped = (key: string) =>
  encodeURIComponent(JSON.stringify({ label: [key] }));
async function container(c: Container): Promise<ContainerView> {
  const x = await read<Details>(c.Id, "json");
  return {
    id: x.Id,
    name: x.Name.slice(1),
    image: x.Image,
    status: x.State.Status,
    created: x.Created,
    started: x.State.Running ? x.State.StartedAt : null,
    restarts: x.RestartCount,
    dockerHealth: x.State.Health?.Status ?? null,
    cpu: x.HostConfig.NanoCpus / 1e9,
    memory: x.HostConfig.Memory / 1048576,
    networks: Object.keys(x.NetworkSettings.Networks).filter((n) =>
      ["bridge", "deployforge-edge"].includes(n),
    ),
    ports: Object.entries(x.NetworkSettings.Ports ?? {}).flatMap(
      ([port, bindings]) =>
        (bindings ?? [])
          .filter((b) => b.HostIp === "127.0.0.1")
          .map((b) => "127.0.0.1:" + b.HostPort + " → " + port),
    ),
  };
}
export async function capacity() {
  const { NCPU, MemTotal } = await dockerGet<{
    NCPU: number;
    MemTotal: number;
  }>("/info");
  return { cpu: NCPU, bytes: MemTotal };
}
const reachable = async (url: string) => {
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(900),
      redirect: "error",
    });
    await r.body?.cancel();
    return r.ok;
  } catch {
    return false;
  }
};
async function sample() {
  const projects = await db.project.findMany({
    select: {
      id: true,
      deployments: {
        where: {
          OR: [
            { container: { not: null } },
            { image: { not: null } },
            { action: { not: null } },
            { role: { in: ["ACTIVE", "CANDIDATE", "PREVIOUS"] } },
          ],
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  const [limits, apps, images, gates, networks, prometheus, grafana, redis] =
    await Promise.all([
      capacity(),
      dockerGet<Container[]>("/containers/json?all=1&filters=" + scoped(label)),
      dockerGet<Image[]>("/images/json?filters=" + scoped(label)),
      dockerGet<Container[]>(
        "/containers/json?all=1&filters=" + scoped("io.deployforge.gateway=3"),
      ),
      dockerGet<{ Name: string }[]>(
        "/networks?filters=" + scoped("io.deployforge.gateway=3"),
      ),
      reachable("http://127.0.0.1:59090/-/ready"),
      reachable("http://127.0.0.1:53000/api/health"),
      Promise.race([
        jobs()
          .getJobCounts("waiting")
          .then(() => true)
          .catch(() => false),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), 900),
        ),
      ]),
    ]);
  const gateway = gates.some(
    (g) => g.Names.includes("/deployforge-nginx") && g.State === "running",
  );
  const edge = networks.some((n) => n.Name === "deployforge-edge");
  for (const p of projects) {
    try {
      const releases = await Promise.all(
        p.deployments.map(async (d) => {
          const c = apps.find(
            (c) =>
              c.Labels[label] === d.id &&
              c.Names.includes("/" + name(d.id)) &&
              (!d.container || c.Id === d.container),
          );
          const tag = name(d.id) + ":local",
            i = images.find(
              (i) =>
                i.Labels?.[label] === d.id &&
                i.RepoTags?.includes(tag) &&
                (!d.image || i.Id === d.image),
            );
          const runtime = c ? await container(c) : null;
          const image = i
            ? {
                id: i.Id,
                tag,
                bytes: i.Size,
                created: new Date(i.Created * 1000).toISOString(),
              }
            : null;
          return {
            id: d.id,
            sha: d.sha,
            branch: d.branch,
            role: d.role,
            stage: d.stage,
            phase: d.phase,
            action: d.action,
            condition: d.condition,
            checkedAt: d.checkedAt?.toISOString() ?? null,
            failure: d.failure,
            runtime,
            image,
          };
        }),
      );
      const active = p.deployments.find((d) => d.role === "ACTIVE");
      const result = active && gateway ? await probe(active, true) : undefined;
      const route =
        releases.find(
          (r) => r.id === result?.release && r.runtime?.status === "running",
        )?.id ?? null;
      const snapshot: Topology = {
        capacity: limits,
        services: { postgres: true, redis, prometheus, grafana, gateway },
        edge,
        route,
        url: stable(p.id),
        releases,
      };
      const data = { snapshot, observedAt: new Date() };
      await db.inventory.upsert({
        where: { projectId: p.id },
        update: data,
        create: { projectId: p.id, ...data },
      });
    } catch {
      console.error("Inventory refresh deferred", p.id);
    }
  }
}
export function startDiscovery() {
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await sample();
    } catch {
      console.error("Inventory unavailable");
    } finally {
      busy = false;
    }
  }
  void tick();
  setInterval(tick, 2000).unref();
}
