(() => {
  const $ = (id) => document.getElementById(id);
  const offline =
    "Live deployment engine is currently offline. Explore the project showcase and verified deployment results below.";
  const labels = {
    checking: "Checking server availability.",
    online:
      "Engine ready. Operator sign-in is required for real deployments on the Mac.",
    starting:
      "Local services are starting. Live access will enable after all checks pass.",
    degraded:
      "The Mac is reachable, but a required service is unavailable. Live access is paused.",
    offline,
  };
  let active = false,
    submitting = false,
    starting = false,
    timer,
    seq = 0,
    cleaning = false;
  const controls = ["deploy", "rollback", "prepare", "experiment", "cleanup"];
  function lock() {
    controls.forEach((k) => ($(k).disabled = true));
  }
  function closeWorkspace() {
    active = false;
    cleaning = false;
    lock();
    $("workspace").hidden = true;
    for (const id of [
      "log",
      "history",
      "traffic",
      "resources",
      "lab-info",
      "live-message",
    ])
      $(id).replaceChildren();
  }
  function status(state) {
    if (!Object.hasOwn(labels, state)) state = "offline";
    $("availability").dataset.state = state;
    $("availability").textContent = state[0].toUpperCase() + state.slice(1);
    $("availability-text").textContent = labels[state];
    $("launch").disabled = state !== "online" || submitting;
    $("launch").hidden = active && state === "online";
    $("retry").hidden = !["offline", "degraded", "starting"].includes(state);
    $("startup").hidden = !["degraded", "starting"].includes(state);
    if (state !== "online" && state !== "checking") {
      if (active) {
        closeWorkspace();
        $("loss").hidden = false;
      }
      if (!starting || state === "offline") {
        $("operator").hidden = true;
        $("access").value = "";
      }
    }
    if (state === "online" && starting) {
      $("operator").hidden = true;
      $("access").value = "";
      starting = false;
    }
  }
  async function call(action, fields = {}) {
    try {
      const response = await fetch("/api/live", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json", "X-DF-Live": "1" },
        body: JSON.stringify({ action, ...fields }),
        signal: AbortSignal.timeout(action === "status" ? 6500 : 13500),
      });
      const data = await response.json();
      if (!response.ok) return { ...data, code: response.status };
      return data;
    } catch {
      return { state: "offline" };
    }
  }
  function render(data) {
    const t = data.traffic,
      info = data.infra,
      lab = data.lab,
      report = lab.report;
    $("traffic").textContent = t
      ? "HTTP " +
        t.status +
        " · V" +
        (t.version || "?") +
        " · " +
        t.release.slice(0, 8)
      : "No verified release response yet.";
    const usage = info.usage || {};
    const units = [
      info.status,
      info.containers == null ? "" : info.containers + " containers",
      Number.isFinite(usage.cpu) ? usage.cpu.toFixed(2) + "% CPU" : "",
      Number.isFinite(usage.memory)
        ? (usage.memory / 1048576).toFixed(1) + " MiB"
        : "",
    ];
    $("resources").textContent = info.stale
      ? "Awaiting fresh inventory."
      : units.filter(Boolean).join(" · ") || "No container samples yet.";
    $("history").replaceChildren(
      ...data.releases.map((d) => {
        const row = document.createElement("tr");
        for (const value of [
          "V" + d.version,
          d.sha,
          d.stage,
          d.phase,
          d.role,
          d.health,
          d.rollback,
        ]) {
          const cell = document.createElement("td");
          cell.textContent = value || "—";
          row.append(cell);
        }
        return row;
      }),
    );
    const log = $("log"),
      follow = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
    const text =
      data.logs
        .map(
          (l) => l.time.slice(11, 19) + " UTC  " + l.source + "  " + l.message,
        )
        .join("\n") || "No logs for this demo in the last 24 hours.";
    if (log.textContent !== text) {
      log.textContent = text;
      if (follow) log.scrollTop = log.scrollHeight;
    }
    $("lab-info").textContent = [
      data.preparing
        ? "Preparing the isolated release pair…"
        : data.preparationError
          ? "Preparation failed. Check the local worker."
          : lab.ready
            ? "Disposable project ready."
            : "Faults are restricted to the disposable project.",
      report
        ? [
            report.kind,
            report.state,
            report.failed + " failed probes",
            report.downtime == null
              ? ""
              : "Observed interruption " + report.downtime + " ms",
            report.recovery == null
              ? ""
              : "Recovery " + report.recovery + " ms",
            report.after?.total
              ? "After recovery " + report.after.ok + "/" + report.after.total
              : "",
          ]
            .filter(Boolean)
            .join(" · ")
        : "",
    ].join(" ");
    const locked = submitting || data.busy || cleaning;
    controls.forEach((k) => ($(k).disabled = locked));
    $("rollback").disabled =
      locked || !data.releases.some((d) => d.canRollback);
    $("experiment").disabled = locked || !lab.ready;
  }
  function later() {
    clearTimeout(timer);
    timer = setTimeout(
      () => void poll(),
      document.hidden
        ? 60000
        : active
          ? 4000
          : $("availability").dataset.state === "starting"
            ? 5500
            : 30000,
    );
  }
  function operator(start) {
    starting = start;
    $("operator").hidden = false;
    $("operator").querySelector("[type=submit]").textContent = start
      ? "Start services"
      : "Sign in";
    $("access").focus();
  }
  async function poll(manual = false) {
    if (submitting) return;
    const n = ++seq;
    if (manual) status("checking");
    const r = await call(active ? "view" : "status");
    if (n !== seq) return;
    if (r.code === 401) {
      closeWorkspace();
      operator(false);
      $("live-message").textContent = "Session expired. Sign in to continue.";
    } else if (r.state === "online" && active && r.releases) {
      status("online");
      render(r);
      if (cleaning && !r.cleaning) {
        cleaning = false;
        $("live-message").textContent = "Demo cleanup complete.";
        render(r);
      }
    } else if (r.code === 409 && active) {
      lock();
    } else status(r.state || "degraded");
    later();
  }
  $("retry").onclick = () => poll(true);
  $("startup").onclick = () => operator(true);
  $("launch").onclick = async () => {
    $("live-message").textContent = "";
    $("loss").hidden = true;
    await poll(true);
    if (!$("launch").disabled) operator(false);
  };
  $("dismiss").onclick = () => {
    $("operator").hidden = true;
    $("access").value = "";
    starting = false;
  };
  $("operator").onsubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    submitting = true;
    seq++;
    clearTimeout(timer);
    const button = e.target.querySelector("[type=submit]");
    button.disabled = true;
    const start = starting;
    const pending = call(start ? "start" : "login", { key: $("access").value });
    $("access").value = "";
    const r = await pending;
    submitting = false;
    button.disabled = false;
    $("live-message").textContent = r.error || "";
    if (!r.error) {
      $("operator").hidden = true;
      starting = false;
      if (!start && r.state === "online") {
        active = true;
        lock();
        $("workspace").hidden = false;
        $("workspace").scrollIntoView({ block: "nearest" });
      }
      status(r.state);
      await poll();
    } else later();
  };
  $("logout").onclick = async () => {
    seq++;
    clearTimeout(timer);
    closeWorkspace();
    await call("logout");
    await poll(true);
  };
  async function change(action, fields = {}) {
    if (!active || submitting) return;
    submitting = true;
    lock();
    const n = ++seq;
    clearTimeout(timer);
    $("live-message").textContent = "Sending request…";
    const r = await call(action, fields);
    submitting = false;
    if (n !== seq) return;
    if (r.code === 401) {
      closeWorkspace();
      operator(false);
    } else if (r.state && r.state !== "online") {
      status(r.state);
      later();
      return;
    }
    if (action === "clean" && !r.error) cleaning = !!r.cleaning;
    $("live-message").textContent =
      r.error || (cleaning ? "Cleaning up disposable releases…" : "");

    await poll();
  }
  $("deploy").onclick = () =>
    change("deploy", { version: Number($("version").value) });
  $("rollback").onclick = () => change("rollback");
  $("prepare").onclick = () => change("prepare");
  $("cleanup").onclick = () => change("clean");
  $("experiment").onclick = () =>
    change("experiment", { kind: $("kind").value });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void poll();
    else later();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void poll(true);
  });
  void poll();
})();
