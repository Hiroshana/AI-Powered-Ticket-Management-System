import { useQuery } from '@tanstack/react-query'
import { AlertCircleIcon } from 'lucide-react'
import TicketsPerDayChart from '@/components/TicketsPerDayChart'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import { type DashboardStats, formatDuration } from '@/lib/dashboard'

const number = new Intl.NumberFormat()

function Stat({ label, value, hint }: { label: string; value: string | undefined; hint: string }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl font-semibold tabular-nums">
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
      <h1 className="text-2xl font-bold">Dashboard</h1>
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
          <Stat label="Open tickets" value={data && number.format(data.openTickets)} hint="Waiting for an agent" />
          <Stat
            label="Resolved by AI"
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
      {!error && (data ? <TicketsPerDayChart days={data.ticketsPerDay} /> : <Skeleton className="h-80 w-full" />)}
    </section>
  )
}
