// Mirrors the TicketStatus / TicketCategory enums in server/prisma/schema.prisma
// and the GET /api/tickets response. Keep them in sync.

// NEW and PROCESSING belong to AI auto-resolution: a ticket is NEW on arrival,
// PROCESSING while the AI tries to answer it, then RESOLVED or OPEN.
export const ticketStatusLabels = {
  NEW: 'New',
  PROCESSING: 'Processing',
  OPEN: 'Open',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
} as const

export const ticketCategoryLabels = {
  GENERAL_QUESTION: 'General Question',
  TECHNICAL_QUESTION: 'Technical Question',
  REFUND_REQUEST: 'Refund Request',
} as const

export type TicketStatus = keyof typeof ticketStatusLabels
export type TicketCategory = keyof typeof ticketCategoryLabels

export const isTicketStatus = (value: unknown): value is TicketStatus =>
  typeof value === 'string' && Object.hasOwn(ticketStatusLabels, value)

// The statuses agents can set (PATCH /api/tickets/:id rejects NEW and PROCESSING).
export const agentTicketStatuses = ['OPEN', 'RESOLVED', 'CLOSED'] as const satisfies readonly TicketStatus[]
export type AgentTicketStatus = (typeof agentTicketStatuses)[number]
export const isAgentTicketStatus = (value: unknown): value is AgentTicketStatus =>
  (agentTicketStatuses as readonly unknown[]).includes(value)

export const isTicketCategory = (value: unknown): value is TicketCategory =>
  typeof value === 'string' && Object.hasOwn(ticketCategoryLabels, value)

// The list's `assignee` filter: the signed-in user's tickets, or unassigned ones.
export const assigneeFilterLabels = {
  me: 'Assigned to me',
  none: 'Unassigned',
} as const
export type AssigneeFilter = keyof typeof assigneeFilterLabels
export const isAssigneeFilter = (value: unknown): value is AssigneeFilter =>
  typeof value === 'string' && Object.hasOwn(assigneeFilterLabels, value)

// GET /api/tickets/counts: open tickets in each sidebar queue, counted like the
// list with status=OPEN (and assignee=me / none). Keep in sync with the server.
export type TicketCounts = { open: number; mine: number; unassigned: number }

// Columns GET /api/tickets can sort by (server/src/routes/tickets.ts). Keep in sync.
export const ticketSortKeys = [
  'id',
  'subject',
  'fromName',
  'status',
  'category',
  'assignee',
  'createdAt',
] as const
export type TicketSortKey = (typeof ticketSortKeys)[number]
export type SortOrder = 'asc' | 'desc'

export const isTicketSortKey = (value: unknown): value is TicketSortKey =>
  typeof value === 'string' && (ticketSortKeys as readonly string[]).includes(value)

export const isSortOrder = (value: unknown): value is SortOrder => value === 'asc' || value === 'desc'

export const DEFAULT_SORT: TicketSortKey = 'createdAt'
export const DEFAULT_ORDER: SortOrder = 'desc'

// Rows-per-page choices. The server accepts 1–100 and defaults to 10.
export const pageSizeOptions = [10, 15, 20, 25, 50, 100] as const
export type PageSize = (typeof pageSizeOptions)[number]
export const DEFAULT_PAGE_SIZE: PageSize = 10

export const isPageSize = (value: unknown): value is PageSize =>
  (pageSizeOptions as readonly unknown[]).includes(value)

export type TicketListItem = {
  id: number
  subject: string
  fromName: string
  fromEmail: string
  status: TicketStatus
  // Answered and resolved by AI auto-resolution. The list leaves these out
  // unless asked for with `ai=show`.
  resolvedByAi: boolean
  category: TicketCategory | null
  createdAt: string
  assignee: { id: string; name: string } | null
}

export type TicketListResponse = {
  tickets: TicketListItem[]
  total: number
  page: number
  pageSize: number
  sort: TicketSortKey
  order: SortOrder
}

// GET /api/tickets/:id: the list fields plus the email body.
export type TicketDetail = TicketListItem & {
  body: string
  updatedAt: string
}

// Location state the ticket list passes to the detail page, so "Back to
// tickets" returns to the same search, filters, sort and page.
export type TicketListLocationState = { listSearch: string }

export const listSearchFrom = (state: unknown): string => {
  const search = (state as Partial<TicketListLocationState> | null)?.listSearch
  return typeof search === 'string' && (search === '' || search.startsWith('?')) ? search : ''
}

// GET /api/tickets/assignees: active users a ticket can be assigned to.
export type Assignee = { id: string; name: string }
export type AssigneesResponse = { users: Assignee[] }

// PATCH /api/tickets/:id body: any subset of these fields (at least one).
// `assigneeId: null` unassigns; `category: null` clears the category.
export type TicketUpdate = Partial<{
  assigneeId: string | null
  status: AgentTicketStatus
  category: TicketCategory | null
}>

// GET /api/tickets/:id/replies (oldest first) and POST's 201 body. `author` is
// null for an AI reply (`fromAi`) or if the user row was removed.
export type TicketReply = {
  id: number
  body: string
  createdAt: string
  author: { id: string; name: string } | null
  fromAi: boolean
}
export type TicketRepliesResponse = { replies: TicketReply[] }
