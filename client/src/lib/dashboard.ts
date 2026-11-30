// Keep in sync with DashboardStats in server/src/routes/dashboard.ts.
export type DashboardStats = {
  totalTickets: number
  openTickets: number
  aiResolvedTickets: number
  aiResolvedPercent: number
  averageResolutionSeconds: number | null
  // The last 30 UTC days, oldest first, ending today; days without tickets are 0.
  ticketsPerDay: DayCount[]
  // Every ticket in exactly one group; they add up to totalTickets.
  ticketBreakdown: TicketBreakdown
}

export type TicketBreakdown = {
  // NEW or PROCESSING: the AI is still working on them.
  withAi: number
  // OPEN.
  waitingForAgent: number
  // RESOLVED or CLOSED, split by who resolved them.
  resolvedByAi: number
  resolvedByAgents: number
}

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// A duration in the two largest units: "45m", "3h 20m", "2d 4h". "—" for none.
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—'
  if (seconds < MINUTE) return '< 1m'
  const days = Math.floor(seconds / DAY)
  const hours = Math.floor((seconds % DAY) / HOUR)
  const minutes = Math.floor((seconds % HOUR) / MINUTE)
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  return `${minutes}m`
}

// A UTC calendar day ("YYYY-MM-DD") and the tickets created on it.
export type DayCount = { date: string; count: number }

const dayFormats = {
  short: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  long: new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
}

// "Nov 3" (short) or "Mon, Nov 3, 2026" (long) for a "YYYY-MM-DD" UTC day.
export function formatDay(date: string, style: keyof typeof dayFormats = 'short'): string {
  return dayFormats[style].format(new Date(`${date}T00:00:00Z`))
}
