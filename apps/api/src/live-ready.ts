import { createServer } from "node:http";
import type { Worker } from "bullmq";
import { dockerGet } from "./docker-read";
import { jobs } from "./engine";

// Optional loopback-only witness. The public bridge cannot access the Docker socket.
export function witness(worker: Worker, fresh: () => boolean) {
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" || req.url !== "/ready") {
      res.writeHead(404).end();
      return;
    }
    const deadline = setTimeout(() => res.writeHead(503).end(), 1550);
    const [docker, queue] = await Promise.all([
      dockerGet<{ NCPU: number }>("/info").then(
        (d) => d.NCPU > 0,
        () => false,
      ),
      worker.client
        .then(async (c) => c.status === "ready" && !(await jobs().isPaused()))
        .catch(() => false),
    ]);
    clearTimeout(deadline);
    if (!res.writableEnded) {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          docker,
          worker: queue && fresh() && worker.isRunning() && !worker.isPaused(),
        }),
      );
    }
  });
  server.on("error", () =>
    console.error("Worker readiness listener unavailable"),
  );
  server.listen(59101, "127.0.0.1");
  return server;
}
