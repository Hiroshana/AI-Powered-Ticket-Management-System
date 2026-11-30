import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Server } from "node:http";
import { createApp } from "./app.ts";
import { prisma } from "./lib/prisma.ts";
import { createCredentialUser } from "./lib/users.ts";
import { CHART_DAYS, toDashboardStats, type DashboardStats } from "./routes/dashboard.ts";

const id = crypto.randomUUID();
const password = "correct-horse-battery";
const agent = { email: `dashboard-agent-${id}@example.com`, name: "Dashboard Agent", role: "AGENT" as const };
const sender = `dashboard-sender-${id}@example.com`;
const origin = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";
const HOUR = 60 * 60 * 1000;
const created = new Date(Date.UTC(2999, 0, 1));
const after = (hours: number) => new Date(created.getTime() + hours * HOUR);

let server: Server;
let baseUrl: string;
let cookie: string;

beforeAll(async () => {
  await createCredentialUser({ ...agent, password });
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  const addr = server.address();
  baseUrl = `http://localhost:${typeof addr === "object" && addr ? addr.port : 0}`;
  const res = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ email: agent.email, password }),
  });
  expect(res.status).toBe(200);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});

afterAll(async () => {
  server.close();
  await prisma.ticket.deleteMany({ where: { fromEmail: sender } });
  await prisma.user.deleteMany({ where: { email: agent.email } });
});

async function stats() {
  const res = await fetch(`${baseUrl}/api/dashboard`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return (await res.json()) as DashboardStats;
}

// Average resolution time of every resolved ticket in the DB, computed in JS:
// an independent check of the SQL (the test DB is shared with other files).
async function expectedAverage() {
  const rows = await prisma.ticket.findMany({
    where: { resolvedAt: { not: null } },
    select: { createdAt: true, resolvedAt: true },
  });
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, r) => sum + (r.resolvedAt!.getTime() - r.createdAt.getTime()), 0);
  return Math.round(total / rows.length / 1000);
}

test("GET /api/dashboard without a session returns 401", async () => {
  const res = await fetch(`${baseUrl}/api/dashboard`);
  expect(res.status).toBe(401);
});

test("counts tickets, open tickets and AI-resolved tickets, and averages resolution times", async () => {
  const before = await stats();

  const ticket = (data: { status: "NEW" | "PROCESSING" | "OPEN" | "RESOLVED" | "CLOSED"; resolvedByAi?: boolean; resolvedAt?: Date }) =>
    prisma.ticket.create({
      data: { subject: `dashboard ${id}`, body: "Body", fromEmail: sender, fromName: "Dee", createdAt: created, ...data },
    });
  await ticket({ status: "OPEN" });
  await ticket({ status: "OPEN" });
  await ticket({ status: "NEW" });
  await ticket({ status: "PROCESSING" });
  await ticket({ status: "RESOLVED", resolvedByAi: true, resolvedAt: after(1) });
  await ticket({ status: "CLOSED", resolvedAt: after(5) });

  const now = await stats();
  expect(now.totalTickets - before.totalTickets).toBe(6);
  // NEW and PROCESSING tickets are still with the AI, not open for agents.
  expect(now.openTickets - before.openTickets).toBe(2);
  expect(now.aiResolvedTickets - before.aiResolvedTickets).toBe(1);
  expect(now.aiResolvedPercent).toBe(Math.round((now.aiResolvedTickets / now.totalTickets) * 1000) / 10);
  expect(now.averageResolutionSeconds).toBe(await expectedAverage());
});

test("ticketBreakdown puts every ticket in one group, by status and who resolved it", async () => {
  const before = (await stats()).ticketBreakdown;

  const ticket = (data: { status: "NEW" | "PROCESSING" | "OPEN" | "RESOLVED" | "CLOSED"; resolvedByAi?: boolean }) =>
    prisma.ticket.create({
      data: { subject: `breakdown ${id}`, body: "Body", fromEmail: sender, fromName: "Dee", createdAt: created, ...data },
    });
  await ticket({ status: "NEW" });
  await ticket({ status: "PROCESSING" });
  await ticket({ status: "OPEN" });
  // Reopened after the AI resolved it: waiting for an agent again.
  await ticket({ status: "OPEN", resolvedByAi: true });
  await ticket({ status: "RESOLVED", resolvedByAi: true });
  await ticket({ status: "CLOSED", resolvedByAi: true });
  await ticket({ status: "RESOLVED" });

  const now = await stats();
  const { ticketBreakdown: after } = now;
  expect(after.withAi - before.withAi).toBe(2);
  expect(after.waitingForAgent - before.waitingForAgent).toBe(2);
  expect(after.resolvedByAi - before.resolvedByAi).toBe(2);
  expect(after.resolvedByAgents - before.resolvedByAgents).toBe(1);
  expect(after.withAi + after.waitingForAgent + after.resolvedByAi + after.resolvedByAgents).toBe(now.totalTickets);
  expect(after.waitingForAgent).toBe(now.openTickets);
});

test("tickets without resolvedAt don't count towards the average", async () => {
  await prisma.ticket.create({
    data: { subject: `dashboard ${id}`, body: "Body", fromEmail: sender, fromName: "Dee", status: "RESOLVED", createdAt: created },
  });
  expect((await stats()).averageResolutionSeconds).toBe(await expectedAverage());
});

describe("ticketsPerDay", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const utcDay = (date: Date) => date.toISOString().slice(0, 10);
  const countOn = (body: DashboardStats, day: string) => body.ticketsPerDay.find((d) => d.date === day)?.count;

  test("covers the last 30 UTC days, oldest first, ending today, with every day present", async () => {
    const { ticketsPerDay } = await stats();
    expect(ticketsPerDay).toHaveLength(CHART_DAYS);
    const today = Date.parse(`${utcDay(new Date())}T00:00:00Z`);
    expect(ticketsPerDay.map((d) => d.date)).toEqual(
      Array.from({ length: CHART_DAYS }, (_, i) => utcDay(new Date(today - (CHART_DAYS - 1 - i) * DAY))),
    );
    for (const day of ticketsPerDay) expect(Number.isInteger(day.count) && day.count >= 0).toBe(true);
  });

  test("counts tickets on the UTC day they were created, and leaves out older ones", async () => {
    const now = new Date();
    const today = utcDay(now);
    const startOfToday = new Date(`${today}T00:00:00Z`);
    const twoDaysAgo = utcDay(new Date(startOfToday.getTime() - 2 * DAY));
    const oldestDay = utcDay(new Date(startOfToday.getTime() - (CHART_DAYS - 1) * DAY));
    const before = await stats();

    const ticket = (createdAt: Date) =>
      prisma.ticket.create({
        data: { subject: `per-day ${id}`, body: "Body", fromEmail: sender, fromName: "Dee", createdAt },
      });
    await ticket(startOfToday); // midnight belongs to today
    await ticket(now);
    await ticket(new Date(startOfToday.getTime() - 2 * DAY + 60_000));
    await ticket(new Date(startOfToday.getTime() - CHART_DAYS * DAY)); // a day too old

    const after = await stats();
    expect(countOn(after, today)! - countOn(before, today)!).toBe(2);
    expect(countOn(after, twoDaysAgo)! - countOn(before, twoDaysAgo)!).toBe(1);
    expect(countOn(after, oldestDay)).toBe(countOn(before, oldestDay));
    const sum = (body: DashboardStats) => body.ticketsPerDay.reduce((s, d) => s + d.count, 0);
    expect(sum(after) - sum(before)).toBe(3);
  });
});

describe("toDashboardStats", () => {
  test("no tickets: 0% and no average", () => {
    expect(toDashboardStats({ totalTickets: 0, openTickets: 0, aiResolvedTickets: 0, averageResolutionSeconds: null, ticketsPerDay: [], ticketBreakdown: { withAi: 0, waitingForAgent: 0, resolvedByAi: 0, resolvedByAgents: 0 } })).toEqual({
      totalTickets: 0,
      openTickets: 0,
      aiResolvedTickets: 0,
      aiResolvedPercent: 0,
      averageResolutionSeconds: null,
      ticketsPerDay: [],
      ticketBreakdown: { withAi: 0, waitingForAgent: 0, resolvedByAi: 0, resolvedByAgents: 0 },
    });
  });

  test("rounds the percentage to one decimal and the average to whole seconds", () => {
    expect(toDashboardStats({ totalTickets: 3, openTickets: 1, aiResolvedTickets: 1, averageResolutionSeconds: 90.6, ticketsPerDay: [], ticketBreakdown: { withAi: 0, waitingForAgent: 0, resolvedByAi: 0, resolvedByAgents: 0 } })).toMatchObject({
      aiResolvedPercent: 33.3,
      averageResolutionSeconds: 91,
    });
    expect(toDashboardStats({ totalTickets: 3, openTickets: 0, aiResolvedTickets: 2, averageResolutionSeconds: 0, ticketsPerDay: [], ticketBreakdown: { withAi: 0, waitingForAgent: 0, resolvedByAi: 0, resolvedByAgents: 0 } })).toMatchObject({
      aiResolvedPercent: 66.7,
      averageResolutionSeconds: 0,
    });
  });
});
