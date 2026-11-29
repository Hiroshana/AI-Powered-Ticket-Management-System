import { createApp } from "./app.ts";
import { startJobs, stopJobs } from "./jobs.ts";

const port = Number(process.env.PORT ?? 3000);

// Background workers (pg-boss) run in the same process as the API.
await startJobs();

const server = createApp().listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});

// Graceful shutdown: stop taking requests, let running jobs finish, then exit.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close();
    void stopJobs().finally(() => process.exit(0));
  });
}
