import { useQuery } from '@tanstack/react-query'
import { AlertCircleIcon } from 'lucide-react'
import TicketBreakdownBar from '@/components/TicketBreakdownBar'
import TicketsPerDayChart from '@/components/TicketsPerDayChart'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { api } from '@/lib/api'
import { type DashboardStats, formatDuration } from '@/lib/dashboard'

const number = new Intl.NumberFormat()

// A status colour on a metric ties it to the matching ticket status badges.
const tones = { open: 'bg-status-open', ai: 'bg-status-ai' } as const

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: string | undefined
  hint: string
  tone?: keyof typeof tones
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2 font-medium">
          {tone && <span aria-hidden="true" className={cn('size-2 rounded-full', tones[tone])} />}
          {label}
        </CardDescription>
        <CardTitle className="text-3xl font-bold tracking-tight tabular-nums">
          {value ?? <Skeleton className="h-9 w-20" aria-hidden="true" />}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">{hint}</CardContent>
    </Card>
  )
}

export default function DashboardPage() {
  const { data, error, isPending } = useQuery({
    queryKey: ['dashboard'],
    queryFn: async ({ signal }) => (await api.get<DashboardStats>('/dashboard', { signal })).data,
  })

  return (
    <section className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">How many tickets came in, and how many the AI answered for you.</p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertCircleIcon />
          <AlertDescription>Could not load the dashboard. Please try again.</AlertDescription>
        </Alert>
      )}
      {isPending && <span role="status" className="sr-only">Loading…</span>}
      {!error && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Total tickets" value={data && number.format(data.totalTickets)} hint="All tickets received" />
          <Stat label="Open tickets" value={data && number.format(data.openTickets)} hint="Waiting for an agent" tone="open" />
          <Stat
            label="Resolved by AI"
            tone="ai"
            value={data && number.format(data.aiResolvedTickets)}
            hint="Answered from the knowledge base"
          />
          <Stat
            label="% resolved by AI"
            value={data && `${data.aiResolvedPercent}%`}
            hint="Of all tickets"
          />
          <Stat
            label="Avg. resolution time"
            value={data && formatDuration(data.averageResolutionSeconds)}
            hint="From arrival to resolved or closed"
          />
        </div>
      )}
      {!error && (data ? <TicketBreakdownBar breakdown={data.ticketBreakdown} /> : <Skeleton className="h-36 w-full" />)}
      {!error && (data ? <TicketsPerDayChart days={data.ticketsPerDay} /> : <Skeleton className="h-80 w-full" />)}
    </section>
  )
}
