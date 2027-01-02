# Operating the DeployForge live demo

[Public portfolio and live demo](https://deployforge-portfolio-six.vercel.app/#live) · [Full local walkthrough](DEMO_GUIDE.md) · [Local security review](SECURITY.md)

Vercel Hobby serves the static portfolio and one server-side function. The Mac runs the signed gateway, local API, database, queue, worker, Docker and Nginx. Static rendering, the five original screenshots, diagrams, benchmark results and GitHub links work independently of the Mac. Recorded results never become live readings.

## Everyday commands

Run from the project root on the configured Mac. Keep the original `.env` and `.local` directories private.

| Command | Effect |
|---|---|
| `./democtl start` | Verify the sample, install or start the two per-user login agents, restore prerequisites and enable the signed Funnel. Allow time for a cold start. |
| `./democtl status` | Show agent state, dedicated node and Funnel configuration, gateway permission, cleanup state and local readiness. Check the public page separately to confirm external connectivity. |
| `./democtl off` | Revoke public access immediately and remove the dedicated Funnel configuration. Local work and cleanup continue. |
| `./democtl on` | Restore the dedicated Funnel. Sign in again. |
| `./democtl stop` | Cut access, drain sample and lab containers through the worker and unload both login agents until the next start. |
| `./democtl key` | Show the operator key in a private terminal only. Keep it out of screenshots, recordings, shell arguments and chat. |

The supervisor starts missing DeployForge prerequisites and monitors its own children. The dedicated node runs in userspace with DNS and route acceptance disabled. It does not change the system VPN or Docker context. Login agents resume at user login while installed. Normal macOS sleep and power settings remain in effect. The website cannot wake the Mac, start a powered-off machine or bypass a stopped Funnel.

Stop removes the demo workload. The existing Colima profile, PostgreSQL, Redis, Nginx, monitoring and local projects are shared with the full application and stay available. There is no global Docker prune or database reset. If cleanup cannot finish within four minutes, public access stays off, the command reports the issue and the local worker continues retrying. Restore the dependency, check status and rerun stop. Avoid stopping during unrelated local deployments.

## Live walkthrough

1. Open the production link above. **Checking** verifies the API, PostgreSQL readiness, Redis PING, Docker engine, worker heartbeat and queue, and Nginx. The browser rechecks before opening sign-in.
2. When **Online**, select **Launch Live Demo** and enter the operator key. Use only the exact production hostname. No public guest deployments are enabled.
3. Deploy V1 and wait for a stable HTTP 200. Deploy V2. Compare the Nginx release ID and version with the active history row, build logs and fresh resource observations. **Roll back** restores the previous release.
4. With a healthy release active, V3 demonstrates failed readiness. V4 becomes unhealthy after promotion and triggers automatic recovery. Wait for the restored HTTP 200 before continuing.
5. **Prepare disposable lab** creates a separate release pair. Choose a bounded fault and inspect the actual recovery report. Allow the recovery cooldown between incidents.
6. **Clean up demo** requests removal of the demo and lab releases. Sign out. History remains in the scoped account. Use `./democtl off` or `./democtl stop` when public access is no longer required.

**Starting** indicates a reachable gateway during initialization. **Degraded** identifies a reachable gateway with a failed dependency. Both disable launch. **Operator service recovery** accepts the operator key and requests a fixed local startup routine. **Offline** indicates an unreachable or unverified gateway. A lost session hides the dashboard and offers a return to the showcase. Retry manually or wait for the next automatic check.

## Security and limits

- The browser uses only same-origin JSON POST requests to `/api/live`. The Vercel function checks production host, Origin, content type, a custom header, fetch metadata when present, request size and an action allowlist. Status responses are uncached. The normal public refresh interval is 30 seconds. Active dashboards refresh every four seconds. Hidden tabs back off to one minute.
- The function sends HMAC-SHA256 authenticated requests to a fixed HTTPS destination. It rejects redirects and verifies signed responses bound to a fresh nonce. The gateway rejects requests over 30 seconds from its clock, reused nonces, unsigned requests and other paths. Funnel terminates HTTPS on 443 and forwards only to the gateway at `127.0.0.1:4187`. The worker witness at `127.0.0.1:59101` stays local. No general API proxy, Docker socket, database, cluster management, Terraform or shell endpoint is published.
- The gateway issues opaque 30-minute sessions. The browser receives a Secure, HttpOnly, SameSite=Strict host cookie. The internal application session remains on the Mac. The gateway limits concurrent operator sessions to four, authentication to five attempts per client per minute, changes to 12 per minute and deployment, rollback, preparation and experiment requests combined to 20 per hour. These in-memory counters reset on restart. The function adds per-instance limits.
- A dedicated account can use only the reviewed Git fixture `deployforge-local/demo@main`. This reserved name maps to a local Git repository. The four pinned commits are checked against the two reviewed files during setup. Operators cannot supply a repository URL, Dockerfile, build command, environment variables, port or resource limit.
- The deployment worker and its BullMQ queue each allow one build at a time. Sample build containers have a 0.5 CPU and 256 MiB budget. Build deadlines are 75 seconds for normal sample releases and 30 seconds for the lab. Each runtime is limited to 0.5 CPU, 128 MiB and 100 processes. These are per-container limits. Blue-green switching can briefly run two releases. The existing Colima profile has two CPUs and 2 GiB of RAM.
- The worker removes intermediate build containers and temporary checkouts. The gateway schedules scoped cleanup 30 minutes after the last operation, including the disposable lab and standby. Viewing the dashboard does not extend the deadline. Cleanup resumes after sleep or dependency recovery. The worker validates resource ownership before removal.
- This is a trusted operator demo. The local worker is privileged. Keep arbitrary code and credentials out of samples. Free service limits, Mac availability, a signed-in user session and network connectivity constrain uptime.

## Configuration and verification

The current Mac is configured. On a replacement Apple Silicon host, complete the [local setup](../README.md#fresh-apple-silicon-installation), build the API, prepare the Git fixture and monitoring, and stop duplicate API and worker processes. Use the dedicated `deployforge` Colima profile and Homebrew command-line binaries under `/opt/homebrew/bin`. Use `./democtl login` to authorize the dedicated node under the personal account and approve [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) and HTTPS. Funnel certificate hostnames are public. Never treat the hostname as a credential.

`./democtl start` creates separate random operator, signing and local account credentials with private permissions under ignored `.local/live`. The two agent labels are `dev.deployforge.funnel` and `dev.deployforge.live`. The node socket, state and agent logs are under `~/Library/Application Support/DeployForge/`. Do not commit, print or upload these files.

For an initial installation only, authenticate the Vercel CLI to the existing Hobby project. From the repository root, `python3 live/vercel-env.py` supplies `DF_LIVE_URL` and `DF_LIVE_KEY` as sensitive production settings via standard input. The operator key stays on the Mac. Redeploy the [allowlisted showcase build](../showcase/README.md) after any production setting change. Ordinary starts and stops require no redeploy.

Run `node live/check-bridge.cjs` on a healthy configured Mac to check request integrity and authorization. Run `node live/check-public.cjs online` or `node live/check-public.cjs offline` against the matching state. Only on an empty disposable demo account, `node live/check-releases.cjs --disposable` runs real builds, switches traffic, checks automatic rollback and requests cleanup. Keep private output under `.local/live`.

## Verification record

The following checks used the production Vercel URL and the dedicated Mac engine. The browser ran in fresh Chrome contexts. No workstation shutdown or system power change was used.

| Check | Observed result |
|---|---|
| Desktop and mobile | At 1440 and 390 pixels, launch was gated correctly online and offline. All five screenshots loaded, the expanded viewer worked, and results and architecture remained available. The authenticated dashboard fit a 390-pixel viewport. |
| Unavailable Mac engine | With both demo agents stopped, Vercel still served the portfolio. Offline copy and Retry worked. Disconnecting just the tunnel during a session hid the dashboard, offered a return to the gallery and recovered automatically. |
| Dependency checks | Stopping the API, stopping the deployment worker and briefly suspending project Redis separately produced Degraded and disabled launch. Restoring each returned the page to Online. Operator service recovery restarted both supervised processes. |
| Release and recovery | V1 and V2 each became stable and served HTTP 200. The promoted V4 returned HTTP 503 and rolled back to V2 with HTTP 200. A separate manual rollback restored V1 with HTTP 200. The dashboard reported matching release IDs, real build logs, history and fresh running inventory. |
| Resilience | The public lab prepared a separate Git release pair, ran the termination drill, observed 2,271 ms of downtime and recorded 16 successful probes out of 16 after recovery. This is one observation, not an uptime guarantee. |
| Access | The relay rejected a foreign origin (403), unauthenticated deployment (401) and an extra repository field (400). Signed loopback tests rejected invalid proofs, replay, stale requests, invalid startup keys and unsupported actions. A session issued before switching access off failed after reopening. |
| Resource controls | BullMQ reported global concurrency 1. Docker reported 500,000,000 NanoCPUs, 134,217,728 bytes and a PID limit of 100 on the restored release. Aging only the disposable activity timestamp exercised the 30-minute cleanup path. |
| Shutdown | Stop removed the active lab and standby, left the original application and four existing service containers running, unloaded both agents and removed Funnel. Start restored all six checks. The queue had no active, waiting or delayed work. |
