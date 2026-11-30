import { Router } from "express";
import { prisma } from "../lib/prisma.ts";
import { requireAuth } from "../middleware/auth.ts";

export const dashboardRouter = Router();

// How many days the tickets-per-day chart covers, today included.
export const CHART_DAYS = 30;

// A UTC calendar day ("YYYY-MM-DD") and the tickets created on it.
export type DayCount = { date: string; count: number };

// Keep in sync with DashboardStats in client/src/lib/dashboard.ts.
export type DashboardStats = {
  totalTickets: number;
  // OPEN only: the agents' queue (NEW/PROCESSING are still with the AI).
  openTickets: number;
  aiResolvedTickets: number;
  // AI-resolved ÷ all tickets, in percent with one decimal.
  aiResolvedPercent: number;
  // Average resolvedAt − createdAt in whole seconds; null when nothing has a resolvedAt.
  averageResolutionSeconds: number | null;
  // The last CHART_DAYS UTC days, oldest first, ending today; days without tickets are 0.
  ticketsPerDay: DayCount[];
  // Every ticket in exactly one group (they add up to totalTickets), by status:
  // NEW/PROCESSING, OPEN, and RESOLVED/CLOSED split by who resolved it.
  ticketBreakdown: TicketBreakdown;
};

export type TicketBreakdown = {
  withAi: number;
  waitingForAgent: number;
  resolvedByAi: number;
  resolvedByAgents: number;
};

export function toDashboardStats(counts: Omit<DashboardStats, "aiResolvedPercent">): DashboardStats {
  const { totalTickets, aiResolvedTickets, averageResolutionSeconds: avg } = counts;
  return {
    ...counts,
    aiResolvedPercent: totalTickets === 0 ? 0 : Math.round((aiResolvedTickets / totalTickets) * 1000) / 10,
    averageResolutionSeconds: avg === null ? null : Math.round(avg),
  };
}

// Any signed-in user can see the dashboard.
dashboardRouter.get("/", requireAuth, async (_req, res) => {
  // Sent together in one transaction (one round of queries, one connection).
  const [totalTickets, openTickets, aiResolvedTickets, average, ticketsPerDay, breakdown] = await prisma.$transaction([
    prisma.ticket.count(),
    prisma.ticket.count({ where: { status: "OPEN" } }),
    prisma.ticket.count({ where: { resolvedByAi: true } }),
    // aggregate() can't average a difference of two columns.
    prisma.$queryRaw<{ avg: number | null }[]>`
      SELECT AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")))::float8 AS avg
      FROM "ticket"
      WHERE "resolvedAt" IS NOT NULL`,
    // "createdAt" is stored in UTC (timestamp without time zone), so days are
    // UTC days. generate_series fills in the days without tickets.
    prisma.$queryRaw<DayCount[]>`
      SELECT to_char(day, 'YYYY-MM-DD') AS date, COUNT(t.id)::int AS count
      FROM generate_series(
        (now() AT TIME ZONE 'UTC')::date - ${CHART_DAYS - 1}::int,
        (now() AT TIME ZONE 'UTC')::date,
        interval '1 day'
      ) AS day
      LEFT JOIN "ticket" t ON t."createdAt" >= day AND t."createdAt" < day + interval '1 day'
      GROUP BY day
      ORDER BY day`,
    prisma.$queryRaw<TicketBreakdown[]>`
      SELECT
        COUNT(*) FILTER (WHERE status IN ('NEW', 'PROCESSING'))::int AS "withAi",
        COUNT(*) FILTER (WHERE status = 'OPEN')::int AS "waitingForAgent",
        COUNT(*) FILTER (WHERE status IN ('RESOLVED', 'CLOSED') AND "resolvedByAi")::int AS "resolvedByAi",
        COUNT(*) FILTER (WHERE status IN ('RESOLVED', 'CLOSED') AND NOT "resolvedByAi")::int AS "resolvedByAgents"
      FROM "ticket"`,
  ]);

  res.json(
    toDashboardStats({
      totalTickets,
      openTickets,
      aiResolvedTickets,
      averageResolutionSeconds: average[0]?.avg ?? null,
      ticketsPerDay,
      ticketBreakdown: breakdown[0] ?? { withAi: 0, waitingForAgent: 0, resolvedByAi: 0, resolvedByAgents: 0 },
    }),
  );
});
