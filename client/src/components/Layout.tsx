import { InboxIcon, LayoutDashboardIcon, LogOutIcon, UsersIcon, type LucideIcon } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { api } from '@/lib/api'
import type { AssigneeFilter, TicketCounts } from '@/lib/tickets'
import { cn } from '@/lib/utils'
import { authClient } from '../lib/auth-client.ts'
import { queryClient } from '../lib/query-client.ts'

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? '').slice(0, 2)
  return letters.toUpperCase()
}

function SidebarLink({
  to,
  active,
  icon: Icon,
  count,
  children,
}: {
  to: string
  active: boolean
  icon?: LucideIcon
  count?: number
  children: string
}) {
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground hover:bg-muted',
      )}
    >
      {Icon && <Icon aria-hidden className="size-4 shrink-0" />}
      <span className="grow">{children}</span>
      {count !== undefined && (
        <span className={cn('text-xs tabular-nums', active ? 'font-semibold' : 'text-muted-foreground')}>{count}</span>
      )}
    </Link>
  )
}

// Shortcuts into the ticket list for open tickets. Each is a list URL, so the
// list's own filters still work on top of it.
const queues = [
  { label: 'Needs an agent', assignee: '', count: 'open' },
  { label: 'Assigned to me', assignee: 'me', count: 'mine' },
  { label: 'Unassigned', assignee: 'none', count: 'unassigned' },
] as const satisfies readonly { label: string; assignee: '' | AssigneeFilter; count: keyof TicketCounts }[]

const queueUrl = (assignee: string) => `/tickets?status=OPEN${assignee ? `&assignee=${assignee}` : ''}`

// New tickets arrive by email, so the counts also refresh once a minute.
const COUNTS_REFRESH_MS = 60_000

export default function Layout() {
  const navigate = useNavigate()
  const { data: session } = authClient.useSession()
  const { pathname, search } = useLocation()
  const params = new URLSearchParams(search)

  // Under "tickets" in the cache, so saving a ticket field refreshes it too.
  const { data: counts } = useQuery({
    queryKey: ['tickets', 'counts'],
    queryFn: async ({ signal }) => (await api.get<TicketCounts>('/tickets/counts', { signal })).data,
    enabled: !!session,
    refetchInterval: COUNTS_REFRESH_MS,
  })

  const onTickets = pathname === '/tickets'
  const activeQueue = queues.find(
    (queue) => onTickets && params.get('status') === 'OPEN' && (params.get('assignee') ?? '') === queue.assignee,
  )

  async function handleSignOut() {
    await authClient.signOut()
    queryClient.clear()
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* The sidebar is the page's banner: brand, navigation and the signed-in user.
          On small screens it sits on top of the page instead. */}
      {/* From md up the sidebar is fixed to the left edge at full window height
          and never scrolls with the page; it scrolls on its own only if the
          window is too short for it. <main> leaves room for it with md:ml-60. */}
      <header className="border-b border-sidebar-border bg-sidebar text-sidebar-foreground md:fixed md:inset-y-0 md:left-0 md:z-30 md:w-60 md:overflow-y-auto md:border-r md:border-b-0">
        <div className="flex flex-col gap-4 px-3 py-4 md:min-h-full md:gap-6 md:py-5">
        <Link to="/" className="flex items-center gap-2.5 rounded-md px-2 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
          <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M4 6h16M4 12h10M4 18h6" />
            </svg>
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-bold">Ticket Management</span>
            <span className="text-xs text-muted-foreground">AI-powered support</span>
          </span>
        </Link>

        {session && (
          <nav aria-label="Main" className="flex flex-row flex-wrap gap-1 md:flex-col">
            <SidebarLink to="/" active={pathname === '/'} icon={LayoutDashboardIcon}>
              Dashboard
            </SidebarLink>
            <SidebarLink
              to="/tickets"
              active={pathname.startsWith('/tickets') && !activeQueue}
              icon={InboxIcon}
            >
              Tickets
            </SidebarLink>
            {session.user.role === 'ADMIN' && (
              <SidebarLink to="/users" active={pathname.startsWith('/users')} icon={UsersIcon}>
                Users
              </SidebarLink>
            )}
          </nav>
        )}

        {session && (
          <nav aria-labelledby="queues-heading" className="flex flex-col gap-1">
            <h2 id="queues-heading" className="px-2.5 text-xs font-medium text-muted-foreground">
              Open tickets
            </h2>
            <div className="flex flex-row flex-wrap gap-1 md:flex-col">
              {queues.map((queue) => (
                <SidebarLink
                  key={queue.label}
                  to={queueUrl(queue.assignee)}
                  active={activeQueue === queue}
                  count={counts?.[queue.count]}
                >
                  {queue.label}
                </SidebarLink>
              ))}
            </div>
          </nav>
        )}

        {session && (
          <div className="flex items-center gap-2.5 border-t border-sidebar-border px-1 pt-3 md:mt-auto">
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-xs font-bold text-sidebar-accent-foreground"
            >
              {initials(session.user.name)}
            </span>
            <span className="flex min-w-0 grow flex-col leading-tight">
              <span className="truncate text-sm font-semibold">{session.user.name}</span>
              <span className="text-xs text-muted-foreground">{session.user.role === 'ADMIN' ? 'Admin' : 'Agent'}</span>
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-sidebar-ring outline-none"
            >
              <LogOutIcon aria-hidden="true" className="size-3.5" />
              Sign out
            </button>
          </div>
        )}
        </div>
      </header>
      <main className="min-w-0 px-4 py-6 sm:px-8 sm:py-8 md:ml-60">
        <div className="mx-auto max-w-7xl">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
