# Portfolio verification · 27–28 December 2026

**Target** — Apple Silicon, a dedicated Colima profile and local loopback services. PASS refers to the evidence in that row. Controls exercised through their API are identified separately. Browser checks cover the main paths and responsive widths. They do not establish exhaustive coverage of every browser, setting combination or failure branch.

## Feature matrix

| Phase | Area | Result | Evidence |
|---|---|---|---|
| 1 | Landing, registration, login, account settings and logout | PASS | Password hash, cookie flags, rate limit, expiry, profile persistence and revoked-cookie replay returning 401 |
| 1 | Project forms, private navigation, search and filtering | PASS | Create, edit, cancel, search, filter, delete confirmation and ownership checks. All 14 page routes checked at 390 and 1440 px |
| 1 | GitHub integration | PASS | Live public octocat/Hello-World import through Chrome. [Public Google sample built locally and verified through Nginx](../reports/phase8/publication.json). Mocked missing, private, limited and offline responses |
| 2 | Trusted source, deployment queue and webhook | PASS | Local Git build from verified SHA, unapproved branch denial, HMAC, ref, duplicate delivery and conflict checks |
| 2 | Release lifecycle, history and live logs | PASS | Chrome SSE, filter, search, auto-scroll, download and persisted history. API retry, cancel, restart and stop/remove. Deletion refused with pending or retained resources |
| 2 | Redis outage and missing jobs | PASS | Reused Phase 2 persisted request and stalled-worker recovery in PROGRESS.md. No new Redis outage injected |
| 3 | Nginx, blue-green routing and health | PASS | WebSocket, 111/111 switch probes, rejected V3, invalid configuration restoration and unknown host 404 |
| 3 | Automatic and manual rollback | PASS | V4 failed after promotion, verified fallback, manual V1 recovery, interrupted stabilization, image recreation and missing fallback |
| 4 | CPU, memory, HTTP and performance | PASS | Real Prometheus samples, scoped API reads and dashboard charts in the combined journey |
| 4 | Alerts, logs, comparison and Prometheus interruption | PASS | 16 successes and four deliberate 503s per 20-request batch. Alert acknowledged and resolved. V2 promoted while Prometheus was offline, metrics returned and rollback alert fired |
| 4 | Grafana | PASS | Anonymous request denied. All 20 panels across four dashboards returned recent data |
| 5 | Interactive topology and resource management | PASS | Docker identity, topology, list, dependencies, live logs, mobile graph, restart, resize, rollback, stop, start and removal |
| 6 | Resilience Lab and incidents | PASS | All seven faults, denied targets, cancellation, worker interruption, incident acknowledgment and resolution. Combined journey verified a separate lab project |
| 7 | Builder, Terraform preview and download | PASS | Saved graph values, ten dependency edges, five-file ZIP, confirmed apply and teardown, clean refresh, mobile history and deletion |
| 7 | Local Terraform lifecycle | PASS | Real provider, plan, review, sign-off, HTTP and Docker checks, updates, drift detection, repair and verified destroy |
| 7 | Terraform security and failure handling | PASS | Invalid HCL, unavailable provider, cross-owner access, concurrency, stale and tampered plans. A reviewed follow-up destroy removed two resources after an interrupted teardown |
| 7 | AWS configuration | PASS | Seven Terraform resources, validated inputs, real AWS provider initialization and validation without account access |
| 7 | AWS account, live plan and provisioning | BLOCKED | No authorized credentials. Creation requires separate cost review and approval. No AWS writes or simulated results |
| 8 | Local setup, lint, types, production builds and API tests | PASS | Lockfile install and isolated PostgreSQL, first and repeat migrations, TypeScript, ESLint, both builds and 21/21 tests |
| 8 | Dependency clearance | FAIL | Five package entries remain after the publication fixes, covering two underlying advisories. See [security review](SECURITY.md) |
| 8 | Hosted CI and external deployment | NOT APPLICABLE | Workflow prepared locally. No push, hosted run or deployment authorized |

## Regression outcome

All eight distinct Chrome workflows passed across the completed runs. The account and integrated journey checks passed separately. Deployment and blue-green passed in the first six-workflow run. Four others timed out during long wall-clock gaps and the first Grafana check found no recent data. Only those four browser tests were repeated. Cloud, infrastructure, lab and observability passed together in 5.0 minutes. The follow-up Grafana check returned 4/4 application, 6/6 container, 6/6 reliability and 4/4 gateway panels. The exact cause of the time gaps was not established.

The interrupted test left a partial Terraform teardown and disposable fixtures. A fresh reviewed plan removed only the remaining image and network. Application lifecycle cleanup restored the original one-user, one-project, one-release baseline. All three BullMQ queues had zero waiting, active, delayed or failed jobs. The retained gateway returned HTTP 200 and the expected release ID. Redis, API readiness, Prometheus and Grafana were healthy. Six signed-out API probes returned 401 and the dashboard redirected to login.

[Browser results](../reports/phase8/browser.txt) · [Alert](../screenshots/phase8/alerts.png) · [Comparison](../screenshots/phase8/compare.png)

## One complete journey

[Recorded samples and run IDs](../reports/phase8/journey.json) · [Playwright test](../tests/portfolio.spec.ts)

One disposable account registered and signed in, created a project on the trusted local repository, deployed V1, streamed real logs, downloaded them and verified the application through Nginx. The test checked topology, CPU, memory and HTTP metrics. V2 replaced V1, V3 failed readiness and V2 continued serving. A separate operator-approved project in the same session underwent container termination. The test inspected its incident, returned to the ordinary project, generated local Terraform, reviewed and applied a plan, changed memory in the UI from 96 to 128 MiB and verified the same container ID via Docker. Six successful stack executions persisted before cleanup. It destroyed all three resources, removed disposable records, logged out and confirmed the old cookie received HTTP 401.

### Bounded performance sample

| Operation | Requests | Mean ms | P95 ms | Unexpected failures |
|---|---:|---:|---:|---:|
| Dashboard project list | 10 | 2.50 | 4.61 | 0 |
| Project detail | 10 | 2.56 | 4.96 | 0 |
| Accept deployment job | 3 | 12.07 | 18.86 | 0 |
| Application via Nginx | 16 | 1.26 | 2.93 | 0 |
| Infrastructure snapshot | 8 | 4.56 | 5.55 | 0 |
| Monitoring metrics | 8 | 6.00 | 7.51 | 0 |
| Gateway during switch | 30 | 3.32 | 6.02 | 0 |

These 85 timed requests exclude setup, polling, cleanup and fault probes. P95 uses nearest rank. Enqueue measures acceptance only. The three-sample P95 is the maximum. The switch sampler waited 160 ms between completed requests. It saw 16 V1 and 14 V2 responses, first V2 at 2,469 ms, with no sampled interruption. The short Prometheus window averaged 0.125% of one core across two CPU samples and 10.65 MiB across three memory samples. Its 17 HTTP responses include a separate health request. No capacity or uptime guarantee follows from this run.

| Fault or recovery | Detection ms | Controller recovery ms | Observed interruption ms |
|---|---:|---:|---:|
| Journey lab termination | 2,800 | 3,039 | 2,015 |
| Separate V4 rollback regression | 1,547 | 1,927 | 3,553 |

The termination experiment deliberately failed six of 43 requests and recovered to 16/16 successful after probes. The independent release regression observed 34 failed probes during the deliberate V4 outage. External probes can see service return before controller verification. The nine lab scenarios produced 155/155 successful post-cleanup samples. A deliberately interrupted worker recorded FAILED without fault replay. Its sampling gap prevents an interruption estimate. Expected authorization denials, duplicate requests and validation failures are negative tests.

[Release transcript](../reports/phase8/release.txt) · [Lab measurements](../reports/phase8/lab.csv) · [Terraform actions](../reports/phase8/terraform.json) · [Advisory paths](../reports/phase8/dependencies.json)

## Reproduction

After [setup](../README.md), use an isolated local database and an idle dedicated profile. The CI workflow uses PostgreSQL and runs npm ci, environment initialization, client generation, migrations, lint, type checks, unit/API tests and production builds. It needs no cloud credentials. The following additional tests require the Mac runtime.

- With the normal deployment worker stopped, run `npm run test:releases` and then `npm run test:lab`. Each owns its test worker. Keep Redis and monitoring available. Restart the normal worker afterward.
- With the compiled services and both workers running, use `npm run test:engine`, `npm run test:iac` and `npm run test:portfolio`. The last command creates the combined journey evidence.
- Chrome regression command is `TEST_LIVE_GITHUB=1 TEST_IAC=1 TEST_LAB=1 TEST_MONITORING=1 npm run e2e`. The monitoring test stops and restarts only this profile's Prometheus. The portfolio test is separately opt-in. Leave TEST_LIVE_GITHUB unset for offline CRUD. Keep the Mac awake and avoid concurrent changes to this profile.
- Use `npm run test:grafana` immediately after generating traffic. It requires at least one populated panel per dashboard and prints the actual panel counts. It queries the latest 30 minutes.

## Résumé bullets

- Built a TypeScript deployment platform with Next.js, Express, PostgreSQL and BullMQ, verifying a full local release journey with 85 timed requests and zero unexpected failures.
- Implemented Nginx blue-green routing and automatic rollback, serving 111/111 switch probes and measuring 3.553 seconds of interruption during an induced failure.
- Integrated Prometheus, Grafana and seven controlled resilience scenarios, recording 155/155 successful post-recovery probes across nine lab runs.
- Automated reviewed Terraform plans for Docker and validated AWS templates, verifying in-place memory updates, single-container drift repair and three-resource teardown.
