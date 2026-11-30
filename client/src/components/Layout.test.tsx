import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import type { AxiosResponse } from 'axios'
import { MemoryRouter } from 'react-router'
import { api } from '@/lib/api'

// The real auth client needs a browser origin, so stub the session before
// Layout is loaded (hence the dynamic import).
let role: 'ADMIN' | 'AGENT' = 'AGENT'
mock.module('../lib/auth-client.ts', () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: 'u1', name: 'Ada Lovelace', role } } }),
    signOut: () => Promise.resolve(),
  },
}))
const { default: Layout } = await import('./Layout.tsx')

const getSpy = spyOn(api, 'get')

afterEach(() => {
  getSpy.mockReset()
  role = 'AGENT'
})

function renderAt(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <Layout />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const queues = () => within(screen.getByRole('navigation', { name: 'Open tickets' }))
const main = () => within(screen.getByRole('navigation', { name: 'Main' }))

test('shows the signed-in user and the main links in the banner', () => {
  getSpy.mockResolvedValue({ data: { open: 0, mine: 0, unassigned: 0 } } as AxiosResponse)
  renderAt('/')

  const banner = within(screen.getByRole('banner'))
  expect(banner.getByText('Ada Lovelace')).toBeInTheDocument()
  expect(banner.getByText('Agent')).toBeInTheDocument()
  expect(banner.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  expect(main().getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  expect(main().queryByRole('link', { name: 'Users' })).not.toBeInTheDocument()
})

test('admins also get the Users link', () => {
  role = 'ADMIN'
  getSpy.mockResolvedValue({ data: { open: 0, mine: 0, unassigned: 0 } } as AxiosResponse)
  renderAt('/users')

  expect(main().getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByText('Admin')).toBeInTheDocument()
})

test('the queue links point at the open-ticket lists and show their counts', async () => {
  getSpy.mockResolvedValue({ data: { open: 23, mine: 6, unassigned: 9 } } as AxiosResponse)
  renderAt('/')

  expect(await queues().findByRole('link', { name: 'Needs an agent 23' })).toHaveAttribute(
    'href',
    '/tickets?status=OPEN',
  )
  expect(queues().getByRole('link', { name: 'Assigned to me 6' })).toHaveAttribute(
    'href',
    '/tickets?status=OPEN&assignee=me',
  )
  expect(queues().getByRole('link', { name: 'Unassigned 9' })).toHaveAttribute(
    'href',
    '/tickets?status=OPEN&assignee=none',
  )
  expect(getSpy).toHaveBeenCalledWith('/tickets/counts', expect.objectContaining({ signal: expect.any(AbortSignal) }))
})

test('on a queue URL that queue is current instead of Tickets', async () => {
  getSpy.mockResolvedValue({ data: { open: 23, mine: 6, unassigned: 9 } } as AxiosResponse)
  renderAt('/tickets?status=OPEN&assignee=me&page=2')

  expect(await queues().findByRole('link', { name: 'Assigned to me 6' })).toHaveAttribute('aria-current', 'page')
  expect(queues().getByRole('link', { name: 'Needs an agent 23' })).not.toHaveAttribute('aria-current')
  expect(main().getByRole('link', { name: 'Tickets' })).not.toHaveAttribute('aria-current')
})

test('Tickets is current on other list URLs and on a ticket page', () => {
  getSpy.mockResolvedValue({ data: { open: 0, mine: 0, unassigned: 0 } } as AxiosResponse)
  for (const url of ['/tickets?status=CLOSED', '/tickets/12']) {
    const { unmount } = renderAt(url)
    expect(main().getByRole('link', { name: 'Tickets' })).toHaveAttribute('aria-current', 'page')
    for (const link of queues().getAllByRole('link')) expect(link).not.toHaveAttribute('aria-current')
    unmount()
  }
})
