# DeployForge architecture

## Control plane and runtime

The browser authenticates with Next.js on 127.0.0.1:3100. Next proxies /api to Express on 4000. Express checks the session, origin and project owner, validates input and persists intent in PostgreSQL. The deployment, resilience and Terraform workers consume separate BullMQ queues on Redis. The deployment process also hosts the lab worker, release monitor, metrics collector and inventory discovery. Only workers run Docker operations.

| State | Authority | Recovery |
|---|---|---|
| Users, sessions, project revisions, releases and logs | PostgreSQL | Pending deployment actions carry a job UUID. A 500 ms reconciliation loop re-enqueues missing jobs. |
| Delivery and scheduling | Redis with AOF | One deployment job and one Terraform job at a time. PostgreSQL constraints prevent duplicate pending work per project or stack. |
| Live route | Managed Nginx container | The controller verifies the release header through the gateway and compensates if switching fails. |
| Runtime inventory | Docker on the dedicated Colima profile | Discovery records scoped snapshots. After nine seconds without an update the UI marks data stale and withholds usage. |
| Infrastructure | Local Terraform backend per stack | Compare recorded identities with the private state, then review a fresh plan. Interrupted changes require inspection. |

## Delivery and recovery

1. Resolve an approved repository and branch to a SHA, or verify a supplied SHA is reachable from the approved remote branch. Clone into a temporary directory without Git credentials. Require a root Dockerfile.
2. Build and label the image, start a resource-limited candidate and publish a random loopback port. Startup grace, consecutive successes and a timeout bound readiness.
3. Join the managed edge network. Render the project host and release name, run `nginx -t`, reload, then verify the route. The gateway sets `X-DeployForge-Release`, supports WebSocket upgrades and returns 404 for unknown hosts.
4. Keep the previous release available during stabilization. After stabilization, retain one stopped standby with its image. Failed readiness leaves the current route unchanged. A promoted release that repeatedly fails can trigger rollback. A missing standby can be recreated from its recorded image. Missing both produces an unavailable or failed recovery state.
5. Manual rollback restores code and saved environment. Database changes require their own recovery strategy. The monitor can also restart or recreate a crashed active container. Intentional stops remain stopped. A 60-second cooldown limits repeat recovery.

The database and Nginx cannot share an atomic transaction. Route validation, compensating changes and reconciliation reduce the failure window. The operator should investigate persistent identity mismatches.

## Telemetry and experiments

The collector reads labeled Docker statistics and structured Nginx logs. Health probes are excluded. Prometheus scrapes the worker on port 59100 every five seconds. Grafana reads Prometheus through the Compose network. The application API issues fixed queries scoped to owned releases. HTTP summaries use counter deltas, skip long gaps and report histogram bounds. A quiet release can legitimately lack a percentile. Logs retain up to 1,000 lines per deployment.

The React Flow topology derives edges from recorded inventory and gateway observations. Optional database and service dependencies are user annotations. The separate Terraform graph represents desired resources. Check the Resources tab and a refresh-only plan for current state and drift.

Resilience Lab accepts one operator-approved disposable project at a time. Seven predefined scenarios cover termination, disappearance, unhealthy responses, bounded CPU or memory load, application-level delay and failed promotion. Each run records baseline, fault and post-recovery probes. A gap of more than two seconds can invalidate the downtime estimate. Incident acknowledgment and resolution are operator actions distinct from verified service recovery.

## Terraform worker

The API stores a validated revision and run record. A reconciler submits pending run IDs. The worker regenerates approved files in a private working directory and uses a pinned local provider mirror. It runs fmt, init, validate, plan and show, then filters output for the UI. Apply requires the current reviewed plan, explicit confirmation, matching integrity digest and a plan age under 15 minutes. Edits invalidate pending plans. The same checks bind a destroy plan to its destructive action. The worker applies that exact plan and checks inventory. Native destroy runs only as an empty-state check in local mode.

[Security and authorization](SECURITY.md) · [Measured results](TEST_REPORT.md)
