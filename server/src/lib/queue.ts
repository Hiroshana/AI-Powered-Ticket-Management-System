import { PgBoss } from "pg-boss";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set (see server/.env.example)");
}

// The shared pg-boss instance: a job queue stored in the app's Postgres
// database, in its own `pgboss` schema (created on the first start).
// LISTEN/NOTIFY wakes workers as soon as a job is sent; polling stays on as a
// fallback. Spies let tests wait for a job to finish (see getSpy()).
export const boss = new PgBoss({
  connectionString,
  useListenNotify: true,
  __test__enableSpies: process.env.NODE_ENV === "test",
});

boss.on("error", (error) => console.error("pg-boss error:", error));

let started: Promise<unknown> | undefined;

// Starts pg-boss once; later calls wait for the same start.
export function startQueue() {
  started ??= boss.start();
  return started;
}

// Waits (up to 30 s) for running jobs to finish, then closes pg-boss's pool.
// A later startQueue() starts it again (tests start and stop it per file).
export async function stopQueue() {
  if (!started) return;
  started = undefined;
  await boss.stop({ graceful: true, timeout: 30_000 });
}
