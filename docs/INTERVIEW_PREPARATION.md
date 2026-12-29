# Interview preparation

1. **Why use a queue for deployment?** Image builds take longer than a request and need Docker authority. Express persists an action and returns 202. BullMQ lets the worker run it with a bounded concurrency limit.
2. **What if Redis is offline when a deployment is submitted?** PostgreSQL retains the action and job UUID. Reconciliation looks for missing jobs and enqueues them when the queue recovers. The dashboard can show a queued release in the meantime.
3. **How are duplicate builds prevented?** A project lock serializes submissions. A partial unique index protects pending work. The API compares the commit, branch, repository, settings and decrypted environment to reject an unchanged active release.
4. **How do you know what code was built?** The worker checks the approved repository and branch, verifies SHA ancestry, checks out the exact commit and compares HEAD before building. An approved commit is still privileged source code.
5. **How does a signed push become a deployment?** Check HMAC against raw bytes, event and delivery ID, approved public repository, ref and current tip. A unique delivery field rejects repeats while the deployment record exists.
6. **How do users see live logs?** The API streams stored lines as server-sent events. A cursor supports reconnects, authorization is rechecked, and bounded retention limits replay. The UI can filter, follow or download logs.
7. **How does blue-green promotion work?** Start the candidate separately, wait for consecutive health checks, validate the generated Nginx route, reload and probe the stable hostname for the expected release header.
8. **What happens if a new route is invalid?** The controller restores the prior configuration and verifies routing. A regression injected an invalid config and observed the old version continuing to serve.
9. **How do rejection and rollback differ?** Rejection keeps the unready candidate out of traffic. Rollback restores a previous release after traffic has moved. A stopped standby or its image must still be available. Neither reverses database migrations.
10. **Why can recovery time and observed downtime differ?** Detection starts at an observed failure, controller recovery starts at detection, and external probes sample user impact at discrete intervals. Probe gaps and polling cadence matter.
11. **How are latency and resource data collected?** The worker reads labeled Docker stats and structured gateway logs. Prometheus scrapes the exporter. The UI calculates counter deltas and shows histogram upper bounds. The test harness separately records wall-clock request times.
12. **How do you prevent a resilience drill from targeting the wrong app?** Require ownership, operator approval, a pinned fixture and runtime config, explicit confirmation, one active slot and a fixed action. Faults expire and interruption prevents automatic replay.
13. **Why have two infrastructure diagrams?** The runtime graph represents discovered releases and routes. The Terraform builder represents desired resources and dependencies. A successful plan does not establish that a resource exists.
14. **What prevents applying an old plan?** Stack identity, revision, action, review time, expiry and an integrity digest bind the saved binary to its generated inputs. Apply and destruction require confirmation. A fresh plan is needed after edits.
15. **What prevents a public launch today?** Workers share a trusted host and privileged runtime. Private state needs stronger protection, direct management endpoints need isolation, advisories need upgrades, and live AWS authorization, costs and operations remain unverified.

[Measured results and résumé bullets](TEST_REPORT.md)
