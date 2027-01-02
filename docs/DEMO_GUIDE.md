# An eight-minute DeployForge walkthrough

For the public portfolio and restricted live walkthrough, see the [live demo guide](LIVE_DEMO.md). The full local walkthrough below includes Terraform and requires the private console.

Use a local throwaway account, the built-in repository and a dedicated Colima profile. Keep cloud credentials and AWS authorization unset. Have Chrome and the terminal side by side. Run the [setup checks](../README.md) before presenting.

**Before the timer** — Register the demo account. With both workers and monitoring running, prepare the separate lab fixture and copy the commit IDs in order.

```sh
npm run lab:prepare -- operator@example.com
cat .local/version-{1,2,3,4}.sha
```

Replace the sample email with the registered address. Let two Prometheus scrapes complete. The lab command creates or refreshes two pinned releases. It does not enable faults on ordinary projects.

| Time | Show | Evidence to point out |
|---|---|---|
| 0:00–0:45 | Sign in. Choose New project, enter `https://github.com/deployforge-local/demo`, main, Node and a name. Enter it manually. | The reserved URL maps to a local Git fixture. Public GitHub metadata import is a separate operation. |
| 0:45–1:45 | Open Deployments → New deployment. Resolve the latest commit (V1). Set check interval 1 s, successes 2, failures 2, startup 7 s and stabilization 6 s. Deploy. | Watch build and application output in Live logs. Show the SHA, candidate status and verified active release. |
| 1:45–2:30 | Open the application in Chrome. Reload a few times. Select Infrastructure and open the active node. Visit Observability. | Show the stable host, real container ID, route and metrics. Allow time for collection. A single sample cannot establish a time series. |
| 2:30–3:30 | Deploy V2 by pasting the second SHA with the same settings. Reload the original tab during promotion. | The URL stays constant. Content moves from V1 to V2. The previous version becomes the standby. |
| 3:30–4:30 | Deploy V3 using the same short health settings. Wait for rejection and reload the application. | V2 still serves. Open the failed release timeline. If time allows, V4 instead passes readiness then returns 503 and triggers recovery. Allow for real interruption in that scenario. |
| 4:30–5:45 | Open Resilience Lab. Select **Beacon · Disposable lab**, choose Container termination, review and confirm. Follow Review incident, acknowledge, resolve and export the report. | Explain baseline, failed probes and verified recovery. Compare detection, controller recovery and observed interruption. |
| 5:45–7:30 | In Cloud Infrastructure create a **Local Docker** stack on the ordinary project. Validate, inspect code, generate a plan, review and confirm. Open Resources. Edit memory from 96 to 128 MiB, save and replan. Apply the update. | Show three creates, real output IDs, then one update. Check drift. Plan destroy, review and confirm removal. AWS is a separate configuration-only demo. |
| 7:30–8:00 | Confirm DESTROYED. Return to the dashboard and log out. | Discuss the local trust boundary and which AWS checks remain pending. |

## Cleanup and contingencies

Remove empty stack history from History. For **only** the throwaway projects, stop the active release, select each retained release and remove its container and image. Delete those projects if no history is needed. Do not remove the retained demo or shared services. A fresh rollback or experiment may require a minute of cooldown or another lab preparation.

If a job stays queued, check the worker console and Redis. If monitoring is stale, check [Prometheus](http://127.0.0.1:59090/targets) and wait for scrapes. If serving is healthy, avoid restarting it to fix a chart. If a live dependency is unavailable, use the [dated results](TEST_REPORT.md) and identify them as prior measurements.
