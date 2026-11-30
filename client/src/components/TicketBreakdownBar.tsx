import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { TicketBreakdown } from '@/lib/dashboard'
import { cn } from '@/lib/utils'

const number = new Intl.NumberFormat()

// In bar order, left to right. Colours match the status badges; the two AI
// groups differ in lightness, not just hue.
const groups = [
  { key: 'resolvedByAi', label: 'Resolved by AI', swatch: 'bg-status-ai' },
  { key: 'resolvedByAgents', label: 'Resolved by agents', swatch: 'bg-status-resolved' },
  { key: 'waitingForAgent', label: 'Waiting for an agent', swatch: 'bg-status-open' },
  { key: 'withAi', label: 'Still with the AI', swatch: 'bg-status-ai-muted ring-1 ring-inset ring-status-ai/40' },
] as const satisfies readonly { key: keyof TicketBreakdown; label: string; swatch: string }[]

// Every ticket as one bar, split by where it stands. The groups add up to the
// total, so the bar always fills its width.
export default function TicketBreakdownBar({ breakdown }: { breakdown: TicketBreakdown }) {
  const total = groups.reduce((sum, g) => sum + breakdown[g.key], 0)
  const summary = groups.map((g) => `${number.format(breakdown[g.key])} ${g.label[0].toLowerCase()}${g.label.slice(1)}`).join(', ')

  return (
    <Card aria-labelledby="ticket-breakdown-title">
      <CardHeader>
        <CardTitle id="ticket-breakdown-title">Where every ticket stands</CardTitle>
        <CardDescription>{number.format(total)} tickets</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">No tickets yet. New emails will show up here.</p>
        ) : (
          <>
            <div role="img" aria-label={summary} className="flex h-3 gap-0.5 overflow-hidden rounded-full">
              {groups.map(
                (g) =>
                  breakdown[g.key] > 0 && (
                    <div key={g.key} className={cn('h-full', g.swatch)} style={{ flexGrow: breakdown[g.key] }} />
                  ),
              )}
            </div>
            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {groups.map((g) => (
                <div key={g.key} className="flex items-center gap-2">
                  <span aria-hidden="true" className={cn('size-2.5 rounded-sm', g.swatch)} />
                  <dt className="text-muted-foreground">{g.label}</dt>
                  <dd className="font-semibold tabular-nums">{number.format(breakdown[g.key])}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </CardContent>
    </Card>
  )
}
