import type { Stack } from "@prisma/client";
import { configuration, graph, localName } from "./templates";
import { Failure } from "../github";
import { dockerGet } from "../docker-read";
import { isDeepStrictEqual } from "node:util";

type Values = Record<string, unknown>;
type Resource = { address: string; mode: string; values: Values };
type Delta = {
  address: string;
  mode: string;
  change: {
    actions: string[];
    before: Values | null;
    after: Values | null;
    before_sensitive?: Values;
    after_sensitive?: Values;
  };
};
export type TerraformJSON = {
  values?: {
    root_module?: { resources?: Resource[]; child_modules?: unknown[] };
    outputs?: Record<string, { value: unknown; sensitive: boolean }>;
  };
  resource_changes?: Delta[];
  resource_drift?: Delta[];
  planned_values?: { root_module?: { resources?: Resource[] } };
};
type Identity = { address: string; id: string };
const fields = [
  "name",
  "memory",
  "memory_swap",
  "cpu_quota",
  "cpu_period",
  "image",
  "image_id",
  "repo_digest",
  "cidr_block",
  "instance_type",
  "ami",
  "associate_public_ip_address",
  "map_public_ip_on_launch",
  "ports",
  "root_block_device",
  "ingress",
  "env",
  "driver",
  "read_only",
  "running",
  "must_run",
  "network_mode",
  "subnet_id",
  "vpc_id",
  "gateway_id",
  "route_table_id",
  "route",
  "tags",
];
function scalar(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object") {
    const items = Array.isArray(v) ? v : [v];
    return items
      .map((row) =>
        typeof row === "string"
          ? /^(APP_PORT|DEMO_NAME)=/.test(row) ||
            /^\d+\.\d+\.\d+\.\d+\/32$/.test(row)
            ? row
            : ""
          : Object.entries(row ?? {})
              .filter(([key]) =>
                [
                  "internal",
                  "external",
                  "ip",
                  "volume_size",
                  "volume_type",
                  "from_port",
                  "cidr_blocks",
                  "Name",
                  "cidr_block",
                ].includes(key),
              )
              .map(([k, val]) => k + "=" + scalar(val))
              .join(" "),
      )
      .join(", ")
      .slice(0, 220);
  }
  return String(v).slice(0, 120);
}
function check(stack: Stack, address: string) {
  if (
    !graph(configuration.parse(stack.config)).some((n) => n.address === address)
  )
    throw new Failure(409, "Unrecognized resource in Terraform state or plan.");
}
function labels(stack: Stack, address: string, v: Values) {
  if (stack.provider === "local") {
    if (
      v.name !==
      localName(stack.id) + (address === "docker_image.demo" ? ":local" : "")
    )
      throw new Failure(409, "Local state name does not match this stack.");
  } else if (address !== "aws_route_table_association.public") {
    const tags = v.tags_all as Values;
    if (
      tags?.ManagedBy !== "DeployForge" ||
      tags.Stack !== stack.id ||
      tags.Project !== stack.projectId
    )
      throw new Failure(409, "AWS ownership tags do not match this stack.");
  }
}
export function changes(stack: Stack, list: Delta[] = []) {
  return list
    .filter(
      (x) => x.mode === "managed" && x.change.actions.join(",") !== "no-op",
    )
    .map(({ address, change: c }) => {
      check(stack, address);
      if (c.before) labels(stack, address, c.before);
      const action = c.actions.includes("delete")
        ? c.actions.includes("create")
          ? "replace"
          : "destroy"
        : c.actions.join(",");
      if (!["create", "update", "replace", "destroy"].includes(action))
        throw new Failure(409, "Unrecognized resource action.");
      const diff = fields.flatMap((key) => {
        const a = c.before?.[key],
          b = c.after?.[key];
        if (
          isDeepStrictEqual(a, b) ||
          c.before_sensitive?.[key] === true ||
          c.after_sensitive?.[key] === true ||
          scalar(a) === scalar(b)
        )
          return [];
        return [{ field: key, before: scalar(a), after: scalar(b) }];
      });
      return { address, action, diff };
    });
}
export function snapshot(stack: Stack, tf: TerraformJSON) {
  if (tf.values?.root_module?.child_modules?.length)
    throw new Failure(409, "Nested state is not supported.");
  const recorded = (tf.values?.root_module?.resources ?? [])
    .filter((r) => r.mode === "managed")
    .map(({ address, values }) => {
      check(stack, address);
      labels(stack, address, values);
      const id = address === "docker_image.demo" ? values.image_id : values.id;
      if (typeof id !== "string" || !id)
        throw new Failure(409, "Missing managed resource identity.");
      return { address, id };
    })
    .sort((a, b) => a.address.localeCompare(b.address));
  const outputs: Record<string, string> = {};
  for (const [k, v] of Object.entries(tf.values?.outputs ?? {})) {
    if (
      !v.sensitive &&
      typeof v.value === "string" &&
      [
        "application_url",
        "container_id",
        "network_id",
        "image_id",
        "vpc_id",
        "subnet_id",
        "instance_id",
        "private_ip",
        "public_ip",
      ].includes(k)
    )
      outputs[k] = v.value;
  }
  return { recorded, outputs };
}
export async function inspectLocal(id: string) {
  const filter = encodeURIComponent(
    JSON.stringify({ label: ["io.deployforge.stack=" + id] }),
  );
  const [containers, images, networks] = await Promise.all([
    dockerGet<{ Id: string; Names: string[]; State: string }[]>(
      "/containers/json?all=1&filters=" + filter,
    ),
    dockerGet<{ Id: string; RepoTags: string[] }[]>(
      "/images/json?filters=" + filter,
    ),
    dockerGet<{ Id: string; Name: string }[]>("/networks?filters=" + filter),
  ]);
  const name = localName(id);
  return {
    containers: containers.filter((c) => c.Names.includes("/" + name)),
    images: images.filter((i) => i.RepoTags?.includes(name + ":local")),
    networks: networks.filter((n) => n.Name === name),
  };
}
export async function verifyLocal(
  stack: Stack,
  rows: Identity[],
  exact: boolean,
) {
  const inventory = await inspectLocal(stack.id);
  const map = {
    "docker_container.demo": inventory.containers,
    "docker_network.private": inventory.networks,
    "docker_image.demo": inventory.images,
  };
  for (const [address, found] of Object.entries(map)) {
    const expected = rows.find((x) => x.address === address);
    if (
      found.some((item) => item.Id !== expected?.id) ||
      (exact && expected && !found.length)
    )
      throw new Failure(
        409,
        "Docker ownership or resource verification failed for " + address + ".",
      );
  }
  if (exact && rows.length && inventory.containers[0]?.State !== "running")
    throw new Failure(409, "Container did not reach running state.");
}
export function verifyState(stack: Stack, rows: Identity[]) {
  if (!isDeepStrictEqual(stack.recorded, rows))
    throw new Failure(
      409,
      "State changed outside DeployForge. Operator review required.",
    );
}

// The Docker SDK normalizes unset collections to empty maps and arrays on refresh.
function comparable(value: unknown): unknown {
  if (value == null) return null;
  if (Array.isArray(value)) return value.length ? value.map(comparable) : null;
  if (typeof value === "object") {
    const pairs = Object.entries(value);
    return pairs.length
      ? Object.fromEntries(pairs.map(([k, v]) => [k, comparable(v)]))
      : null;
  }
  return value;
}
// Image build arguments are local inputs. Only the actual tag, image ID and
// digest identify the resulting image on the daemon.
function visibleState(address: string, values: Values | null) {
  if (address === "docker_image.demo" && values) {
    const { name, id, image_id, repo_digest } = values;
    return { name, id, image_id, repo_digest };
  }
  return comparable(values);
}
export function observedDrift(stack: Stack, list: Delta[] = []) {
  return changes(
    stack,
    list.filter(
      (r) =>
        !isDeepStrictEqual(
          visibleState(r.address, r.change.before),
          visibleState(r.address, r.change.after),
        ),
    ),
  );
}
