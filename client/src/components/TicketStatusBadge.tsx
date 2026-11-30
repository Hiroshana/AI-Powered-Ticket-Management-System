import { SparklesIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ticketStatusLabels, type TicketStatus } from '@/lib/tickets'

// Status is the one place the app uses strong colour: amber needs an agent,
// teal is with (or was answered by) the AI, cobalt is resolved, grey is closed.
// The tokens live in index.css (--status-*).
const statusStyles: Record<TicketStatus, { pill: string; dot: string }> = {
  NEW: { pill: 'bg-status-ai-muted text-status-ai-foreground', dot: 'bg-status-ai' },
  PROCESSING: { pill: 'bg-status-ai-muted text-status-ai-foreground', dot: 'bg-status-ai animate-pulse' },
  OPEN: { pill: 'bg-status-open-muted text-status-open-foreground', dot: 'bg-status-open' },
  RESOLVED: { pill: 'bg-status-resolved-muted text-status-resolved-foreground', dot: 'bg-status-resolved' },
  CLOSED: { pill: 'bg-status-closed-muted text-status-closed-foreground', dot: 'bg-status-closed' },
}

const pill = 'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap'

export default function TicketStatusBadge({ status, className }: { status: TicketStatus; className?: string }) {
  const style = statusStyles[status]
  return (
    <span className={cn(pill, style.pill, className)}>
      <span aria-hidden="true" className={cn('size-1.5 rounded-full motion-reduce:animate-none', style.dot)} />
      {ticketStatusLabels[status]}
    </span>
  )
}

// Marks a ticket the AI answered and resolved on its own.
export function AiResolvedBadge({ label = 'AI', title }: { label?: string; title?: string }) {
  return (
    <span title={title} className={cn(pill, 'bg-status-ai-muted text-status-ai-foreground')}>
      <SparklesIcon aria-hidden="true" className="size-3" />
      {label}
    </span>
  )
}
