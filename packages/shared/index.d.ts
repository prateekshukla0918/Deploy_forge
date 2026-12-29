export interface Account {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}
export interface Metadata {
  repositoryName: string;
  repositoryOwner: string;
  repositoryUrl: string;
  description: string;
  defaultBranch: string;
  language: string | null;
  visibility: string;
  repositoryUpdatedAt: string;
}
export interface Project extends Omit<
  Metadata,
  "defaultBranch" | "visibility" | "repositoryUpdatedAt"
> {
  id: string;
  ownerId: string;
  labApprovedAt: string | null;
  name: string;
  framework: string;
  branch: string;
  status: "NOT_DEPLOYED";
  deployments?: { stage: string; role: string; condition: string }[];
  createdAt: string;
  updatedAt: string;
  defaultBranch: string | null;
  visibility: string | null;
  repositoryUpdatedAt: string | null;
}

export type ContainerView = {
  id: string;
  name: string;
  status: string;
  created: string;
  started: string | null;
  restarts: number;
  ports: string[];
  networks: string[];
  cpu: number;
  memory: number;
  dockerHealth: string | null;
  image: string;
};
export type ResourceRelease = {
  id: string;
  sha: string;
  branch: string;
  role: string;
  stage: string;
  phase: string;
  action: string | null;
  condition: string;
  checkedAt: string | null;
  failure: string | null;
  runtime: ContainerView | null;
  image: { id: string; tag: string; bytes: number; created: string } | null;
};
export type Topology = {
  capacity: { cpu: number; bytes: number };
  services: {
    postgres: boolean;
    redis: boolean;
    prometheus: boolean;
    grafana: boolean;
    gateway: boolean;
  };
  edge: boolean;
  route: string | null;
  url: string;
  releases: ResourceRelease[];
};
export type InventoryView = {
  labManaged: boolean;
  id: string;
  name: string;
  dependencies: string[];
  observedAt: string | null;
  stale: boolean;
  snapshot: Topology | null;
  metrics: Record<string, { cpu?: number; memory?: number; time: number }>;
};

export type LabSample = {
  at: number;
  ms: number;
  status: number;
  release: string | null;
  phase: string;
  cpu?: number;
  memory?: number;
  observed?: number;
};
export type LabEvent = { at: number; title: string; detail: string };
export type LabStats = {
  total: number;
  ok: number;
  failed: number;
  availability: number | null;
  mean: number | null;
  p95: number | null;
  cpu: number | null;
  memory: number | null;
  duration: number;
};
export type LabIncident = {
  id: string;
  projectId: string;
  project: { name: string };
  deploymentId: string;
  experimentId: string | null;
  kind: string;
  detectedAt: string;
  firstFailureAt: string | null;
  action: string;
  attempts: number;
  recoveredAt: string | null;
  downtimeMs: number | null;
  status: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  reason: string | null;
};
export type LabIndex = {
  projects: {
    id: string;
    name: string;
    ready: boolean;
    standby: boolean;
    release: string | null;
  }[];
  plans: Record<string, { name: string; effect: string }>;
  runs: {
    id: string;
    projectId: string;
    kind: string;
    state: string;
    createdAt: string;
    outcome: string | null;
  }[];
};
export type LabAlert = {
  id: string;
  metric: string;
  reason: string;
  createdAt: string;
  resolvedAt: string | null;
};
export type LabReport = {
  id: string;
  projectId: string;
  deploymentId: string;
  candidateId: string | null;
  kind: string;
  state: string;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  injectedAt: string | null;
  seconds: number;
  probeMs: number;
  expected: string;
  outcome: string | null;
  cancelled: boolean;
  samples: LabSample[];
  timeline: LabEvent[];
  incident: LabIncident | null;
  alerts: LabAlert[];
  stats: Record<string, LabStats>;
  detectionMs: number | null;
  recoveryMs: number | null;
  downtimeMs: number | null;
  alertMs: number | null;
  attempts: number;
  events: { time: string; detail: string; kind: string }[];
};

export type StackConfig = {
  provider: "local" | "aws";
  name: string;
  port: number;
  cpu?: number;
  memory?: number;
  region?: string;
  os?: string;
  vpc?: string;
  subnet?: string;
  storage?: number;
  instance?: string;
  inbound?: string;
};
export type StackNode = { address: string; title: string; depends: string[] };
export type StackIndex = {
  projects: { id: string; name: string }[];
  stacks: {
    id: string;
    name: string;
    projectId: string;
    provider: string;
    revision: number;
    status: string;
  }[];
  defaults: Record<"aws" | "local", StackConfig>;
  graphs: Record<"aws" | "local", StackNode[]>;
};
export type StackChange = {
  address: string;
  action: string;
  diff: { field: string; before: string; after: string }[];
};
export type StackExecution = {
  id: string;
  operation: string;
  status: string;
  revision: number;
  reviewedAt: string | null;
  createdAt: string;
  endedAt: string | null;
  logs: string[];
  summary: StackChange[];
  drift: StackChange[];
  config: StackConfig;
  planId: string | null;
};
export type StackDetail = StackIndex["stacks"][number] & {
  project: { name: string };
  config: StackConfig;
  busy: boolean;
  runs: StackExecution[];
  readyPlan: string | null;
  expiresAt: number | null;
  expired: boolean;
  files: Record<string, string>;
  outputs: Record<string, string>;
  recorded: { address: string; id: string }[];
  awsEnabled: boolean;
  approved: boolean;
};
