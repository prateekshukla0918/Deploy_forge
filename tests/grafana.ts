import assert from "node:assert/strict";
import "../apps/api/src/config";
const host = "http://127.0.0.1:53000";
async function check() {
  const headers = {
    Authorization:
      "Basic " +
      Buffer.from("admin:" + process.env.GRAFANA_PASSWORD).toString("base64"),
  };
  assert.equal((await fetch(host + "/api/search")).status, 401);
  for (let i = 0; i < 4; i++) {
    const { dashboard } = await (
      await fetch(host + "/api/dashboards/uid/forge-" + i, { headers })
    ).json();
    let populated = 0;
    for (const panel of dashboard.panels) {
      const query = panel.targets[0].expr;
      const url =
        host +
        "/api/datasources/proxy/uid/forge/api/v1/query_range?" +
        new URLSearchParams({
          query,
          start: String(Math.floor(Date.now() / 1000) - 1800),
          end: String(Math.floor(Date.now() / 1000)),
          step: "10",
        });
      const response = await fetch(url, { headers });
      assert(response.ok, "Query failed " + panel.title);
      const result = await response.json();
      if (
        result.data.result.some((r: { values: [number, string][] }) =>
          r.values.some(([, v]) => Number.isFinite(Number(v))),
        )
      )
        populated++;
    }
    console.log(
      dashboard.title,
      populated,
      "of",
      dashboard.panels.length,
      "panels populated",
    );
    assert(populated > 0);
  }
}
check();
