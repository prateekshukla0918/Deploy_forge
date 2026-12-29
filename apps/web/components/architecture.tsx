"use client";
import { useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  Position,
  Handle,
  MarkerType,
  type NodeProps,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Box,
  Container,
  Globe,
  Network,
  Waypoints,
  Route,
  ShieldCheck,
  Server,
  Link2,
  Layers,
} from "lucide-react";
import type { StackConfig, StackNode } from "@deployforge/shared";

const icons = [
  Network,
  Waypoints,
  Globe,
  Route,
  Link2,
  ShieldCheck,
  Server,
  Network,
  Layers,
  Container,
];
const colors = [
  "#78aeff",
  "#85cff0",
  "#56dabc",
  "#b1a4ff",
  "#b1a4ff",
  "#6ed6a4",
  "#ffa061",
  "#78aeff",
  "#b9a4ff",
  "#ff9b5b",
];
const positions = [
  [125, 0],
  [250, 135],
  [0, 135],
  [0, 270],
  [250, 270],
  [500, 135],
  [375, 410],
  [0, 0],
  [255, 0],
  [128, 166],
];
type CardData = { index: number; name: string; info: string; chosen: boolean };
function Card({ data: d }: NodeProps<Node<CardData>>) {
  const Icon = icons[d.index] ?? Box,
    color = colors[d.index];
  return (
    <div
      className="w-[212px] rounded-xl border bg-linear-to-br from-[#21232b] to-[#16171c] px-3 py-3 cursor-pointer shadow-lg"
      style={{ borderColor: d.chosen ? color : "#3a3b42" }}
    >
      <Handle type="target" position={Position.Top} style={{ opacity: 0 }} />
      <div className="flex items-center gap-2 text-sm font-semibold">
        <span
          className="rounded-lg p-2"
          style={{ background: color + "20", color }}
        >
          <Icon />
        </span>
        {d.name}
      </div>
      <div className="text-xs mt-2 font-mono truncate" style={{ color }}>
        {d.info}
      </div>
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0 }} />
    </div>
  );
}
const nodeTypes = { card: Card };
export function Architecture({
  nodes,
  config: c,
  selected,
  onPick,
}: {
  nodes: StackNode[];
  config: StackConfig;
  selected: string;
  onPick: (k: string) => void;
}) {
  const [positionsById, set] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const values = [
    c.vpc,
    c.subnet,
    "Internet access",
    "0.0.0.0/0 → IGW",
    "Public subnet",
    c.inbound ? c.inbound + "/32 · " + c.port : "Inbound closed",
    c.instance + " · " + c.storage + " GiB",
    "Private bridge",
    "Node 22 · Alpine",
    c.cpu + " CPU · " + c.memory + " MiB",
  ];
  const offset = c.provider === "local" ? 7 : 0;
  const edges = nodes.flatMap((n, i) =>
    n.depends.map((source) => {
      const highlight = selected === n.address || selected === source;
      const color = highlight ? colors[offset + i] : "#5a6278";
      return {
        id: source + n.address,
        source,
        target: n.address,
        type: "smoothstep",
        style: { stroke: color, strokeWidth: highlight ? 2.2 : 1.5 },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      };
    }),
  );
  return (
    <div className="min-w-0 rounded-xl border overflow-hidden bg-[#0d0e11]">
      <div className="px-4 py-3 border-b flex gap-3 flex-wrap justify-between text-sm">
        <strong>Architecture</strong>
        <span className="text-zinc-400">
          {nodes.length} template resources · {edges.length} dependencies
        </span>
      </div>
      <div className="h-[360px] sm:h-[455px]">
        <ReactFlow
          key={c.provider}
          colorMode="dark"
          fitView
          fitViewOptions={{ padding: 0.12, maxZoom: 1.25 }}
          minZoom={0.2}
          maxZoom={2}
          nodeTypes={nodeTypes}
          nodes={nodes.map((n, i) => {
            const index = i + offset,
              [x, y] = positions[index];
            return {
              type: "card",
              id: n.address,
              ariaLabel: n.title,
              position: positionsById[n.address] ?? { x, y },
              data: {
                index,
                name: n.title,
                info: values[index] ?? "",
                chosen: selected === n.address,
              },
            };
          })}
          edges={edges}
          deleteKeyCode={null}
          nodesConnectable={false}
          edgesReconnectable={false}
          onNodeClick={(_, n) => onPick(n.id)}
          onNodeDrag={(_, n) => set((p) => ({ ...p, [n.id]: n.position }))}
        >
          <Background color="#373943" gap={18} />
          <Controls orientation="horizontal" showInteractive={false} />
        </ReactFlow>
      </div>
      <div className="border-t flex flex-wrap gap-2 p-3">
        {nodes.map((n) => (
          <button
            type="button"
            key={n.address}
            aria-pressed={n.address === selected}
            onClick={() => onPick(n.address)}
            className="cursor-pointer px-2 py-1 text-xs text-zinc-400 rounded-md bg-white/4 aria-pressed:bg-primary/12 aria-pressed:text-primary"
          >
            {n.title}
          </button>
        ))}
      </div>
    </div>
  );
}
