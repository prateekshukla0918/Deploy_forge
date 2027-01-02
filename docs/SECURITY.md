# Local security review

See [the live demo boundary](LIVE_DEMO.md#security-and-limits) for the separate operator key, short-lived browser session and signed Vercel relay. The controls below describe the full local application.

**Scope** — trusted developer workstation, approved repositories and local services. The review covered source, integration behavior, launch restrictions, a prospective Git manifest and npm advisories. It establishes no security certification or hostile-tenant isolation.

| Control | Evidence and boundary |
|---|---|
| Authentication | Scrypt uses a random 16-byte salt, N=131072, r=8 and p=1. Session tokens contain 32 random bytes. PostgreSQL stores their SHA-256 digests. Tests cover bad login, expiry, logout, rate limits and cross-owner requests. Cookies are HttpOnly, SameSite=Lax and last seven days. Production mode requires HTTPS and uses a Secure host cookie. |
| Request integrity | State changes require the exact APP_ORIGIN. JSON size limits and Zod validate supported inputs. SSE rechecks session ownership. The signed push route is the sole origin exception. |
| Webhooks | POST /api/hooks/{project UUID} requires a raw JSON push with X-Hub-Signature-256, X-GitHub-Event and a UUID X-GitHub-Delivery. Tests cover invalid HMAC, wrong ref, accepted current tip and duplicate rejection. Delivery deduplication lasts while deployment history exists. The webhook has no public listener. |
| Source and secrets | Exact case-sensitive owner/repo@branch approval, public metadata only, fixed GitHub host, redirects disabled and ancestry check. Project-bound AES-256-GCM encrypts runtime variables. Values stay out of API responses. Literal values, common credential patterns and query strings are masked before retention. Transformed secrets can still leak. Never put secrets in builds or logs. |
| Worker boundary | On this Mac both npm service launchers use scripts/services.sb. A connection probe through that launcher returned EPERM on the dedicated Docker socket while the workers used it successfully. The profile also denies reads of stack state. It covers specific local endpoints, with no equivalent enforcement on other systems or direct Node launches. The processes still share a local OS account, filesystem and network. |
| Container limits | Application containers drop capabilities, set no-new-privileges, CPU, memory and PID limits, bounded logs and loopback publishing. Terraform's fixed demo adds a read-only filesystem and non-root user. Source builds and worker access are privileged. Only approve trusted code. See [Docker Engine security](https://docs.docker.com/engine/security/). |
| Monitoring and lab | Application APIs check ownership and reject arbitrary monitoring queries. Direct Prometheus, Redis and worker endpoints rely on loopback and local trust. Grafana requires login. Lab checks the operator flag, pinned releases, fixed runtime settings, confirmation, project lock and global active slot. |
| Terraform | No uploads, arbitrary modules or user command strings. Fixed arguments, strict template inputs, project scoping, review, expiry, integrity checks, provider locks and identity checks. State and backups reside under .local/terraform/stacks/&lt;UUID&gt;/ with directories 0700 and files 0600. They can outlive history and have no application-level encryption. Keep backups private alongside a protected DEPLOY_KEY. |

## Repository and dependency checks

This folder had no Git history. A temporary Git index and the root ignore rules were used to enumerate a proposed checkout. The sample environment, migration SQL and provider lock were present. The real environment, local database, test traces, saved plans and Terraform state were absent. This cannot detect secrets in nonexistent history, manually forced files or future changes. Review staged content and screenshots before publication.

The [original audit](../reports/phase8/dependencies.json) recorded seven affected package entries after the ZIP fix. The [publication check](../reports/phase8/publication.json) verified two scoped overrides, semver 7.8.5 → 7.8.6 under BullMQ and Effect 3.21.0 → 3.22.1 under @prisma/config. Those are the only two changed package versions. Revisit these overrides when upgrading the parent packages.

| Dependency path | Findings left | Exposure and decision |
|---|---|---|
| BullMQ → cron-parser | Two moderate package entries | Required at runtime. The API does not accept cron expressions. The affected parser is 4.9.0. A fixed release requires moving beyond 5.10.0 and changing the parser API. Keep the supported BullMQ version until a tested upgrade. |
| Prisma → @prisma/config → deepmerge-ts | Three high package entries | Prisma CLI is a development dependency and an optional peer of @prisma/client. npm includes the path with `--omit=dev`. It disappears with `--omit=dev --omit=optional`. Only operator-controlled configuration is supplied here. The patched deepmerge-ts version is a major upgrade to 8. Retain the supported dependency chain pending compatibility testing. |

These five entries represent two remaining underlying advisories plus affected parent packages. No forced major upgrade was applied. Restrict configuration and job creation to trusted input. The optional-dependency filter was diagnostic only. A production install may need optional native packages.

## AWS authorization

Validation uses the installed provider without credentials. For a separately authorized plan, set DF_AWS_PROJECT to one project UUID, DF_AWS_ACCOUNT to the 12-digit account and DF_AWS_REGION to the selected region. Use a least-privilege AWS_PROFILE or a temporary AWS access key, secret and session token in the operator environment. Keep credentials out of the frontend and Terraform files. The provider restricts account IDs and reads caller identity.

A VPC, subnet, internet gateway, route table and association, security group and one Amazon Linux EC2 instance comprise the template. It requires IMDSv2 and encrypted gp3 storage. Inbound, outbound and public IP assignment default to closed or disabled. An optional single IPv4 source opens only the app port to that /32 and requests a public IPv4 address. There is no SSH rule, managed load balancer, NAT gateway or application bootstrap.

Before any AWS write, present the exact change set and estimated compute, disk, traffic and IPv4 costs, then obtain separate approval. The operator must record the approved stack, plan, account, operation (plan or destroy-plan), costReviewed=true and nonempty estimate in a private mode-0600 .local/terraform/approvals/&lt;plan-id&gt;.json. Browser review and confirmation still apply. This record is a local attestation. DeployForge does not calculate or cap bills. Keep these settings absent for the normal demo.

Public hosting remains blocked by the local trust model. Isolate workers, runtime networks, secrets and state per trust boundary, address advisories, protect management endpoints and add tested backup, TLS and operational policies before reassessing.
