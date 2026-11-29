import { stopQueue } from "./lib/queue.ts";
import { startAutoResolveWorker } from "./lib/ticket-auto-resolve.ts";
import { startClassifyTicketWorker } from "./lib/ticket-classifier.ts";

// Starts pg-boss and every background worker. Called by src/index.ts before
// the server listens; tests that need workers call it themselves.
export async function startJobs() {
  await startClassifyTicketWorker();
  await startAutoResolveWorker();
}

// Waits (up to 30 s) for running jobs to finish, then closes pg-boss's pool.
// Unfinished jobs are picked up again on the next start.
export async function stopJobs() {
  await stopQueue();
}
