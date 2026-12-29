import { app, db } from "./app";
const server = app.listen(4000, "127.0.0.1", () =>
  console.log("API http://127.0.0.1:4000"),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    setTimeout(() => process.exit(1), 10000).unref();
    server.close(async () => {
      await db.$disconnect();
      process.exit(0);
    });
  });
