import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { type DayCount, formatDay } from '@/lib/dashboard'

// One series, so one color: the cobalt primary (--chart-1), over 3:1 contrast
// on the light and dark card surfaces.
const chartConfig = {
  count: { label: 'Tickets', color: 'var(--chart-1)' },
} satisfies ChartConfig

export default function TicketsPerDayChart({ days }: { days: DayCount[] }) {
  const total = days.reduce((sum, d) => sum + d.count, 0)

  return (
    <Card aria-labelledby="tickets-per-day-title">
      <CardHeader>
        <CardTitle id="tickets-per-day-title">Tickets per day</CardTitle>
        <CardDescription>
          Last {days.length} days (UTC) · {total.toLocaleString()} tickets
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={chartConfig} className="h-64 w-full" aria-hidden="true">
          <BarChart data={days} margin={{ left: -20, right: 4 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={24}
              tickFormatter={(date: string) => formatDay(date)}
            />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
            <ChartTooltip
              cursor={{ fill: 'var(--muted)' }}
              content={<ChartTooltipContent labelFormatter={(date) => formatDay(String(date), 'long')} />}
            />
            <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartContainer>
        {/* The same data for screen readers (the chart itself is hidden from them).
            sr-only goes on a wrapper: a <table> ignores the 1px height and would
            grow to fit its rows, leaving blank space below the page. */}
        <div className="sr-only">
          <table>
            <caption>Tickets per day</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Tickets</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <td>{formatDay(d.date, 'long')}</td>
                  <td>{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
