import { afterEach, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { AxiosResponse } from 'axios'
import { api } from '@/lib/api'
import type { DashboardStats } from '@/lib/dashboard'
import DashboardPage from './DashboardPage.tsx'

const getSpy = spyOn(api, 'get')

afterEach(() => {
  getSpy.mockReset()
})

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <DashboardPage />
    </QueryClientProvider>,
  )
}

const stats: DashboardStats = {
  totalTickets: 1234,
  openTickets: 56,
  aiResolvedTickets: 410,
  aiResolvedPercent: 33.2,
  averageResolutionSeconds: 2 * 86_400 + 4 * 3600,
  ticketsPerDay: [
    { date: '2026-11-28', count: 3 },
    { date: '2026-11-29', count: 5 },
  ],
  ticketBreakdown: { withAi: 8, waitingForAgent: 56, resolvedByAi: 400, resolvedByAgents: 770 },
}

// The value shown in the card with this label. The metric cards come first, so
// a label the breakdown legend shares ("Resolved by AI") resolves to its card.
const valueOf = (label: string) => screen.getAllByText(label)[0]?.nextElementSibling?.textContent

test('shows the five metrics', async () => {
  getSpy.mockResolvedValue({ data: stats } as AxiosResponse)
  renderPage()

  expect(await screen.findByText('1,234')).toBeInTheDocument()
  expect(getSpy).toHaveBeenCalledWith('/dashboard', expect.objectContaining({ signal: expect.any(AbortSignal) }))
  expect(valueOf('Total tickets')).toBe('1,234')
  expect(valueOf('Open tickets')).toBe('56')
  expect(valueOf('Resolved by AI')).toBe('410')
  expect(valueOf('% resolved by AI')).toBe('33.2%')
  expect(valueOf('Avg. resolution time')).toBe('2d 4h')
})

test('shows where every ticket stands as a bar with a legend', async () => {
  getSpy.mockResolvedValue({ data: stats } as AxiosResponse)
  renderPage()

  const bar = await screen.findByRole('img', {
    name: '400 resolved by AI, 770 resolved by agents, 56 waiting for an agent, 8 still with the AI',
  })
  expect(bar.children).toHaveLength(4)
  expect(screen.getByText('1,234 tickets')).toBeInTheDocument()
  const legend = (label: string) => screen.getAllByText(label).at(-1)?.nextElementSibling?.textContent
  expect(legend('Resolved by AI')).toBe('400')
  expect(legend('Resolved by agents')).toBe('770')
  expect(legend('Waiting for an agent')).toBe('56')
  expect(legend('Still with the AI')).toBe('8')
})

test('the breakdown leaves out empty groups', async () => {
  getSpy.mockResolvedValue({
    data: { ...stats, ticketBreakdown: { withAi: 0, waitingForAgent: 2, resolvedByAi: 0, resolvedByAgents: 1 } },
  } as AxiosResponse)
  renderPage()
  expect((await screen.findByRole('img', { name: /waiting for an agent/ })).children).toHaveLength(2)
})

test('shows a dash when no ticket has been resolved yet', async () => {
  getSpy.mockResolvedValue({
    data: {
      ...stats,
      totalTickets: 0,
      openTickets: 0,
      aiResolvedTickets: 0,
      aiResolvedPercent: 0,
      averageResolutionSeconds: null,
      ticketBreakdown: { withAi: 0, waitingForAgent: 0, resolvedByAi: 0, resolvedByAgents: 0 },
    },
  } as AxiosResponse)
  renderPage()

  expect(await screen.findByText('0%')).toBeInTheDocument()
  expect(valueOf('Avg. resolution time')).toBe('—')
  expect(screen.getByText('No tickets yet. New emails will show up here.')).toBeInTheDocument()
})

test('shows a loading state, then an error when the request fails', async () => {
  getSpy.mockRejectedValue(new Error('Network Error'))
  renderPage()

  expect(screen.getByRole('status')).toHaveTextContent('Loading…')
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the dashboard. Please try again.')
  expect(screen.queryByText('Total tickets')).not.toBeInTheDocument()
})

test('shows the tickets-per-day chart below the metrics', async () => {
  getSpy.mockResolvedValue({ data: stats } as AxiosResponse)
  renderPage()

  const caption = await screen.findByText('Last 2 days (UTC) · 8 tickets')
  // Document order: the metric cards come first.
  expect(screen.getByText('Avg. resolution time').compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByRole('table', { name: 'Tickets per day' })).toBeInTheDocument()
})
