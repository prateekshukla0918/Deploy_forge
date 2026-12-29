"use client";
import { useEffect, useState, type ComponentType } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  useReactFlow,
  useStore,
  type Node,
  type Edge,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Box,
  Boxes,
  Container,
  Database,
  Layers,
  Network,
  RadioTower,
  Activity,
  ChartNoAxesCombined,
  Globe,
} from "lucide-react";
import type { InventoryView, ResourceRelease } from "@deployforge/shared";

export type Item = {
  id: string;
  name: string;
  type: string;
  info: string;
  status: string;
  color: string;
  icon: ComponentType<{ className?: string }>;
  release?: ResourceRelease;
  image?: boolean;
  shared?: boolean;
};
const teal = "#49d7ac",
  blue = "#7fabff",
  violet = "#bf9aff",
  orange = "#ff9759";
export function colorFor(status: string) {
  if (/failed|unavailable|unhealthy|missing|degraded/i.test(status))
    return "#fa7979";
  if (/^(online|running|healthy|verified|ready)$/i.test(status)) return teal;
  if (/starting|queued|checking|building|cloning/i.test(status)) return orange;
  return "#9294a2";
}
function Card({ data: r, selected }: NodeProps<Node<Item>>) {
  return (
    <div
      className="infra-card"
      style={{ borderColor: selected ? r.color : undefined }}
    >
      <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
      <div className="flex items-center gap-2">
        <span
          className="rounded-lg p-2"
          style={{ background: r.color + "1c", color: r.color }}
        >
          <r.icon />
        </span>
        <div className="min-w-0">
          <div
            className="text-[10px] uppercase tracking-widest font-semibold"
            style={{ color: r.color }}
          >
            {r.type}
          </div>
          <div className="text-sm truncate font-semibold">{r.name}</div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-xs text-zinc-400">
        <i
          className="size-2 shrink-0 rounded-full"
          style={{ background: colorFor(r.status) }}
        />
        {r.status}
        <span className="ml-auto truncate text-[11px] font-mono">{r.info}</span>
      </div>
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}
const nodeTypes = { resource: Card };
export function layout(view: InventoryView) {
  const snap = view.snapshot!,
    services = snap.services;
  const nodes: Node<Item>[] = [],
    edges: Edge[] = [];
  const add = (data: Item, x: number, y: number) =>
    nodes.push({
      type: "resource",
      id: data.id,
      position: { x, y },
      initialWidth: 202,
      initialHeight: 96,
      data,
      ariaLabel: data.name + " " + data.type + " " + data.status,
    });
  const connect = (
    source: string,
    target: string,
    kind: string,
    color: string,
    dashed = true,
  ) => {
    const active = kind === "Traffic" && !view.stale;
    edges.push({
      id: source + target,
      source,
      target,
      animated: active,
      type: "default",
      label: kind === "Member" || kind === "Declared" ? undefined : kind,
      style: {
        stroke: color,
        strokeWidth: active ? 2.2 : 1.4,
        strokeDasharray: dashed ? "5 5" : undefined,
      },
      labelStyle: { fill: color, fontSize: 11, fontWeight: 500 },
      labelBgStyle: { fill: "#0d1015" },
      markerEnd: active ? { type: MarkerType.ArrowClosed, color } : undefined,
    });
  };
  const status = (value: boolean) => (value ? "Online" : "Unavailable");
  const shared = (
    id: string,
    name: string,
    icon: Item["icon"],
    online: boolean,
    x: number,
    y: number,
    info: string,
    color = blue,
  ) =>
    add(
      {
        id,
        name,
        type: "Platform",
        status: status(online),
        color,
        icon,
        info,
        shared: true,
      },
      x,
      y,
    );
  const rows = [...snap.releases].sort(
    (a, b) =>
      ["ACTIVE", "CANDIDATE", "PREVIOUS", "RESERVE", "RETIRED"].indexOf(
        a.role,
      ) -
      ["ACTIVE", "CANDIDATE", "PREVIOUS", "RESERVE", "RETIRED"].indexOf(b.role),
  );
  add(
    {
      id: "gateway",
      type: "Gateway",
      name: "Nginx",
      icon: RadioTower,
      color: teal,
      info: ":18080",
      shared: true,
      status: status(services.gateway),
    },
    0,
    0,
  );
  if (snap.edge)
    add(
      {
        id: "net",
        type: "Docker network",
        name: "deployforge-edge",
        icon: Network,
        color: blue,
        status: "Present",
        info: "bridge",
        shared: true,
      },
      0,
      156,
    );
  const hasBridge = rows.some((r) => r.runtime?.networks.includes("bridge"));
  if (hasBridge)
    add(
      {
        id: "bridge",
        type: "Docker network",
        name: "bridge",
        icon: Network,
        color: blue,
        status: "Present",
        info: "default",
        shared: true,
      },
      0,
      312,
    );
  const active = rows.find((r) => r.role === "ACTIVE");
  rows.forEach((r, i) => {
    const role: Record<string, string> = {
      ACTIVE: "Active",
      CANDIDATE: "Candidate",
      PREVIOUS: "Standby",
      RESERVE: "Reserve",
      RETIRED: "Stopped",
    };
    const live = r.runtime?.status === "running";
    const state = r.runtime
      ? r.action === "reboot"
        ? "Restarting"
        : live
          ? r.condition
          : r.runtime.status === "exited"
            ? "Stopped"
            : r.runtime.status
      : r.action
        ? r.stage
        : "Missing";
    const y = i * 156;
    add(
      {
        id: r.id,
        type: role[r.role] + " release",
        name: view.name,
        icon: r.runtime ? Container : Box,
        status: state,
        color:
          r.role === "ACTIVE" ? orange : r.role === "CANDIDATE" ? teal : blue,
        info: r.sha.slice(0, 8),
        release: r,
      },
      335,
      y,
    );
    if (snap.route === r.id)
      connect(
        "gateway",
        r.id,
        view.stale ? "Last route" : "Traffic",
        view.stale ? "#9294a2" : teal,
        false,
      );
    for (const n of r.runtime?.networks ?? [])
      connect(n === "bridge" ? "bridge" : "net", r.id, "Member", blue);
    if (r.image) {
      const id = "img" + r.id;
      add(
        {
          id,
          name: r.image.id.replace("sha256:", "").slice(0, 12),
          type: "Docker image",
          info: Math.round(r.image.bytes / 1048576) + " MiB",
          icon: Layers,
          color: violet,
          status: "Local",
          release: r,
          image: true,
        },
        670,
        y,
      );
      if (r.runtime?.image === r.image.id)
        connect(r.id, id, "Image", violet, false);
    }
  });
  const start = Math.max(rows.length, 1) * 156;
  view.dependencies.forEach((name, i) => {
    const id = "dep" + i;
    add(
      {
        id,
        name,
        type: "Declared",
        status: "Unverified",
        icon: name === "External API" ? Globe : Database,
        color: orange,
        info: "External",
      },
      670,
      start + i * 126,
    );
    if (active) connect(active.id, id, "Declared", orange);
  });
  const bottom =
    Math.max(
      hasBridge ? 312 : 156,
      start - 156,
      start + (view.dependencies.length - 1) * 126,
    ) + 170;
  shared("db", "PostgreSQL", Database, services.postgres, 0, bottom, "SQL");
  shared(
    "redis",
    "Redis",
    Boxes,
    services.redis,
    224,
    bottom,
    "Queue",
    "#f68886",
  );
  shared(
    "prom",
    "Prometheus",
    Activity,
    services.prometheus,
    448,
    bottom,
    "Metrics",
    orange,
  );
  shared(
    "graf",
    "Grafana",
    ChartNoAxesCombined,
    services.grafana,
    670,
    bottom,
    "Charts",
    orange,
  );
  return { nodes, edges };
}
const fitOptions = {
  padding: { top: "24px", bottom: "96px", x: "18px" },
  maxZoom: 1.25,
} as const;
function FitOnResize() {
  const { fitView } = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  useEffect(() => {
    if (!width || !height) return;
    const frame = requestAnimationFrame(() => void fitView(fitOptions));
    return () => cancelAnimationFrame(frame);
  }, [width, height, fitView]);
  return null;
}
export function Canvas({
  view,
  select,
  list,
}: {
  view: InventoryView;
  select: (id: string) => void;
  list: boolean;
}) {
  const { nodes, edges } = layout(view);
  const [positions, save] = useState<Record<string, { x: number; y: number }>>(
    {},
  );
  const [focus, highlight] = useState("");
  const related = new Set(
    edges
      .filter((e) => [e.source, e.target].includes(focus))
      .flatMap((e) => [e.source, e.target]),
  );
  if (list)
    return (
      <div className="divide-y divide-zinc-800">
        {nodes.map(({ data: r }) => (
          <button
            key={r.id}
            onClick={() => select(r.id)}
            className="w-full grid grid-cols-[auto_1fr_auto] text-left items-center gap-3 p-4 hover:bg-white/5 cursor-pointer"
          >
            <span style={{ color: r.color }}>
              <r.icon />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{r.name}</div>
              <p className="text-xs">
                {r.type} · {r.info}
              </p>
            </div>
            <span className="text-xs" style={{ color: colorFor(r.status) }}>
              {r.status}
            </span>
          </button>
        ))}
      </div>
    );
  return (
    <div className="h-[clamp(440px,58vh,720px)] bg-[#0d0e11]">
      <ReactFlow
        key={nodes
          .map((n) => n.id)
          .sort()
          .join()}
        colorMode="dark"
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.2}
        maxZoom={2}
        nodesConnectable={false}
        edgesReconnectable={false}
        deleteKeyCode={null}
        nodeTypes={nodeTypes}
        nodes={nodes.map((n) => ({
          ...n,
          position: positions[n.id] ?? n.position,
          selected: n.id === focus,
          style: {
            opacity: focus && n.id !== focus && !related.has(n.id) ? 0.42 : 1,
          },
        }))}
        edges={edges.map((e) => ({
          ...e,
          hidden: false,
          style: {
            ...e.style,
            opacity: !focus || [e.source, e.target].includes(focus) ? 1 : 0.13,
          },
        }))}
        onNodeDrag={(_, n) => save((p) => ({ ...p, [n.id]: n.position }))}
        onNodeMouseEnter={(_, n) => highlight(n.id)}
        onNodeMouseLeave={() => highlight("")}
        onNodeClick={(_, n) => select(n.id)}
        onPaneClick={() => highlight("")}
      >
        <FitOnResize />
        <Background gap={20} size={1.2} color="#363942" />
        <Controls
          showInteractive={false}
          orientation="horizontal"
          fitViewOptions={fitOptions}
        />
        <MiniMap
          className="hidden sm:block"
          nodeStrokeWidth={1}
          nodeStrokeColor="#b6c0d8"
          pannable
          zoomable
          style={{ width: 120, height: 60, background: "#181b23" }}
          nodeColor={(n) => (n.data as Item).color}
          maskColor="#080a1080"
        />
      </ReactFlow>
    </div>
  );
}
