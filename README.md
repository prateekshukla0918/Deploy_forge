# DeployForge

**[Explore the public showcase](https://deployforge-portfolio-six.vercel.app/)** · Browse the five original screenshots and measured results anytime. [Live Demo](https://deployforge-portfolio-six.vercel.app/#live) connects authorized operators to the Mac when the engine is ready.

DeployForge is a local deployment platform for trusted applications. Take a commit through a Docker build, follow live logs, switch traffic between releases, inspect real infrastructure and practice recovery on a disposable application. The Terraform workspace provisions local Docker resources and validates a restricted AWS template.

[Dashboard](http://127.0.0.1:3100/dashboard) · [Eight-minute demo](docs/DEMO_GUIDE.md) · [Verification matrix](docs/TEST_REPORT.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](docs/SECURITY.md) · [Interview Q&A](docs/INTERVIEW_PREPARATION.md) · [Résumé bullets](docs/TEST_REPORT.md#résumé-bullets)

![React Flow view of a deployed application and its gateway](screenshots/infra-graph.png)

## Public showcase and live demo

Vercel serves the portfolio independently. The browser checks a same-origin Vercel function, which exchanges signed requests and responses with a dedicated Tailscale Funnel on the Mac. Launch requires a fresh check of the API, PostgreSQL, Redis, Docker, the worker and Nginx. If the Mac sleeps, shuts down or disconnects, the site retains the tour and results and offers **Retry Connection**.

Only the operator can open the live workspace. It uses the local Git sample, Docker worker, real release history, Nginx traffic, monitoring and disposable lab. The signing key stays server-side. Arbitrary repositories, shell commands, Terraform, Docker access and local account management stay private.

On the **configured Mac**, run these from the project root.

```sh
./democtl start    # Start the agents, prerequisites and public demo
./democtl status   # Inspect local checks, Funnel and cleanup
./democtl stop     # Disable access, clean demo releases and unload both agents
```

Use `./democtl off` to cut access immediately while keeping the engine local and `./democtl on` to reopen it. Read the operator key privately with `./democtl key`. Enter it only on the linked production site. The demo allows one build at a time, limits build containers to 0.5 CPU and 256 MiB and caps each runtime at 0.5 CPU and 128 MiB. Sample containers expire 30 minutes after the last operation. Shared local dependencies and existing projects are preserved on stop. No wake lock, system DNS change or VPN route is needed.

[Operator guide and verification](docs/LIVE_DEMO.md) · [Showcase build](showcase/README.md)

## How it works

```mermaid
flowchart LR
  Site[Vercel showcase] --> Relay[Same-origin function]
  Relay -->|Signed HTTPS| Funnel[Tailscale Funnel]
  Funnel --> Bridge[Mac demo gateway]
  Bridge -->|Scoped sample account| API[Express API]
  UI[Local Next.js dashboard] --> API
  API --> DB[(PostgreSQL + Prisma)]
  API --> Q[(Redis + BullMQ)]
  Q --> W[Deployment and lab worker]
  W <--> DB
  W --> D[Docker on Colima]
  W --> N[Nginx gateway]
  Client[Application traffic] --> N
  N --> A[Active release]
  D --> A
  D --> C[Candidate or standby]
  D --> M[Worker collector]
  N --> M
  P[Prometheus] -->|scrape| M
  API -->|scoped queries| P
  G[Grafana] --> P
  DB -->|pending stack runs| T[Terraform worker]
  T <--> Q
  T --> S[Private local state]
  T --> L[Stack-specific Docker resources]
  T -. validation only .-> AWS[AWS configuration]
```

- **Application delivery** — TypeScript, Next.js, React, Tailwind CSS, Express, Prisma and PostgreSQL. Register, import public GitHub metadata or enter a repository manually, select an approved branch and pin a SHA. Follow the worker through server-sent events. History supports log download, retry, cancellation, stop, restart and removal.
- **Blue-green releases** — A candidate passes consecutive readiness checks before the worker validates and reloads Nginx. The project URL stays stable. The monitor verifies the route, keeps a standby and can roll back an unhealthy promotion. Manual rollback restores a previous image and configuration. Database migrations require separate recovery.
- **Operations** — Prometheus scrapes Docker and Nginx observations every five seconds. Grafana has four dashboards. The app supports scoped charts, logs, alerts, acknowledgments and release comparisons. React Flow shows resource identities, dependencies and live routing. Changing limits creates a candidate from the same commit.
- **Resilience** — The operator provisions a separate fixture for seven bounded faults. Reports include baseline, fault and recovery samples, incident actions and JSON export. A normal application is ineligible.
- **Infrastructure as code** — Select an approved template, edit nodes, inspect or download Terraform, validate, review and confirm a saved plan. The local template builds one image, network and container. Change memory, check drift, review a destroy plan and confirm teardown. AWS validation covers a VPC, public subnet, gateway, route table and association, security group and one EC2 instance. Live AWS planning and provisioning remain unverified and disabled here.

## Full local application on the existing Mac

If the demo agent is running, it already manages the API and deployment worker. Start only `npm run start -w web` and, when needed, `npm run worker:iac` in separate terminals. To switch to the combined local workflow below, run `./democtl stop` first. Avoid duplicate workers.

If [API readiness](http://127.0.0.1:4000/ready) and the dashboard are already available, use them. Keep the existing .env and .local. This installation uses native PostgreSQL on 55432. From the project root, start only missing services.

```sh
pg_ctl -D .local/db status || pg_ctl -D .local/db -l .local/db.log -o "-p 55432 -h 127.0.0.1 -k $PWD/.local" start
colima status deployforge || colima start deployforge --activate=false
docker-compose --context colima-deployforge -p deployforge --profile monitoring up -d redis prometheus grafana
npm start
```

The combined command runs the compiled API, web app, deployment worker and Terraform worker. Use one copy. Ctrl+C stops these processes. For code changes, stop them while idle, then run `npm run db:generate && npm run db:migrate && npm run build` before restarting. For development, run `npm run dev`, `npm run worker` and `npm run worker:iac` in separate terminals.

## Fresh Apple Silicon installation

Use Node.js 24 or the locally tested Node 26.14, npm, Git, Colima, Docker CLI with legacy builder support, standalone docker-compose, curl and unzip. Chrome is used by Playwright. The profile below uses two CPUs and 2 GiB of RAM. Use a fresh working directory and free ports. Choose **one** PostgreSQL instance. These commands use Compose for a new database.

```sh
npm ci
node scripts/init-env.cjs
colima start deployforge --cpu 2 --memory 2 --disk 15 --mount none --activate=false
docker-compose --context colima-deployforge -p deployforge up -d db redis
until docker-compose --context colima-deployforge -p deployforge exec -T db pg_isready -U forge -d deployforge; do sleep 2; done
docker --context colima-deployforge pull node:22-alpine
docker --context colima-deployforge pull nginx:alpine
npm run db:generate
npm run db:migrate
npm run demo
npm run iac:setup
npm run monitoring
npm run build
npm start
```

The environment initializer creates mode-0600 .env once and refuses to overwrite it. The migration script stages the original init migration before engine to preserve existing migration names and checksums. The demo command prepares local Git commits. The worker creates the gateway when it starts. The Apple Silicon installer checks Terraform 1.13.5 and populates the provider mirror for Docker 3.6.2 and AWS 5.100.0. Downloads require network access. Local provisioning needs no AWS credentials. The clean-copy test used an isolated native PostgreSQL cluster. The full Docker runtime checks used the existing dedicated Colima profile.

| Configuration | Purpose |
|---|---|
| POSTGRES_PASSWORD, DATABASE_URL | Matching database password and connection string |
| APP_ORIGIN | Exact browser origin, normally http://127.0.0.1:3100 |
| DEPLOY_KEY | 32 random bytes as hex. Back up privately to retain access to encrypted application settings. |
| TRUSTED_REPOS, LOCAL_DEMO | Comma-separated exact owner/repo@branch approvals. Local fixture uses deployforge-local/demo@main and LOCAL_DEMO=1. |
| WEBHOOK_SECRET, GITHUB_TOKEN | Optional signed push secret and optional server-only public metadata token |
| GRAFANA_PASSWORD, OBSERVABILITY | Local Grafana admin password. Setting OBSERVABILITY=off on the worker disables metrics and alerts. |
| SEED_PASSWORD | Optional password for the seed command. Registration works without seeding. |

Review [.env.example](.env.example) and [AWS authorization](docs/SECURITY.md#aws-authorization). Leave AWS settings unset. EC2, storage, IPv4 and traffic can cost money. Any AWS write needs separate approval after a plan and cost estimate.

## Public GitHub repositories

Import public metadata from a canonical GitHub URL. A deployment additionally requires a reviewed root Dockerfile, an approved branch and a reachable commit. Set the exact `owner/repo@branch` in the private TRUSTED_REPOS list for both API and worker, then restart them. Set the container port and readiness path to match the application. Prefer a reviewed SHA. Keep credentials out of the build context.

The [publication check](reports/phase8/publication.json) built [GoogleCloudPlatform/cloud-run-hello at b53130f](https://github.com/GoogleCloudPlatform/cloud-run-hello/tree/b53130f53156aaa67c2a85dddafe9b35b9357d85) in local Docker with port 8080 and readiness path `/`. Nginx returned HTTP 200 with the expected release ID. The test used temporary approval and left the default allowlist unchanged. No cloud resources were created.

## Try it

1. Register and sign in. Open **New project**, enter `https://github.com/deployforge-local/demo` manually, set branch `main`, framework `Node` and a name. This local identifier does not use the GitHub import button.
2. Select **Deployments → New deployment → Resolve latest commit → Deploy**. Watch Live logs and open the application after promotion. Nginx serves `http://<project-uuid>.localhost:18080`. Read the four SHAs with `cat .local/version-{1,2,3,4}.sha`. V1 and V2 are healthy, V3 fails readiness and V4 fails after promotion.
3. Inspect [Infrastructure](http://127.0.0.1:3100/infrastructure), [Observability](http://127.0.0.1:3100/observability), [Grafana](http://127.0.0.1:53000) and [Prometheus](http://127.0.0.1:59090/targets). Use Grafana's admin login and the private GRAFANA_PASSWORD.
4. Run `npm run lab:prepare -- <registered-email>` with the email substituted, then open [Resilience Lab](http://127.0.0.1:3100/resilience) and [Incidents](http://127.0.0.1:3100/incidents). Use [Cloud Infrastructure](http://127.0.0.1:3100/cloud) on an ordinary project for Terraform.
5. Stop and remove disposable releases and destroy local stacks before deleting projects. History removal is separate. Do not delete local state or credentials as a cleanup shortcut.

## Verification and limitations

During verification on 27–28 December 2026, a clean source copy passed lockfile installation, all eight migrations and 21 unit/API tests. The combined local journey served 30/30 requests across a V1 → V2 switch. In a separate recovery test a deliberate V4 failure produced 3.553 s of sampled interruption. Terraform updated a container from 96 to 128 MiB in place before teardown. These are small local measurements. See [measured results and test commands](docs/TEST_REPORT.md) and the [CI workflow](.github/workflows/ci.yml). The eight distinct browser workflows passed across the original and targeted reruns. All 20 Grafana panels returned data. [The first GitHub Actions run](https://github.com/prateekshukla0918/Deploy_forge/actions/runs/52564244852) passed on 29 December 2026.

| Observability | Terraform builder |
|---|---|
| [![Observed demo metrics](screenshots/phase8/monitoring.png)](screenshots/phase8/monitoring.png) | [![AWS configuration](screenshots/cloud-aws.png)](screenshots/cloud-aws.png) |

[Deployment logs](screenshots/phase8/release.png) · [Rejected candidate](screenshots/phase8/rejected.png) · [Incident](screenshots/phase8/incident.png) · [Plan](screenshots/cloud-plan.png) · [Resource inventory](screenshots/cloud-resources.png) · [Mobile graph](screenshots/infra-mobile-graph.png)

Keep the full API, local console and management ports on loopback. Only the restricted demo gateway is intended for Funnel. Workers have privileged access to a shared Docker VM. Only approve trusted code. File permissions protect local Terraform state without application-level encryption. The macOS launcher blocks access to specific Docker sockets for web and API processes. Direct launches and other operating systems need their own restrictions. The publication check left three high and two moderate npm package entries across two underlying advisories. Further dependency and isolation work remains open. [Security review](docs/SECURITY.md)
