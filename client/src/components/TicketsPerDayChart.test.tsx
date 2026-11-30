import { expect, test } from 'bun:test'
import { render, screen, within } from '@testing-library/react'
import type { DayCount } from '@/lib/dashboard'
import TicketsPerDayChart from './TicketsPerDayChart.tsx'

const days: DayCount[] = [
  { date: '2026-11-27', count: 4 },
  { date: '2026-11-28', count: 0 },
  { date: '2026-11-29', count: 1234 },
]

test('names the chart and shows the period and total', () => {
  render(<TicketsPerDayChart days={days} />)
  expect(screen.getByText('Tickets per day', { selector: '[id="tickets-per-day-title"]' })).toBeInTheDocument()
  expect(screen.getByText('Last 3 days (UTC) · 1,238 tickets')).toBeInTheDocument()
})

test('gives screen readers a table with one row per day, zero days included', () => {
  render(<TicketsPerDayChart days={days} />)
  const table = screen.getByRole('table', { name: 'Tickets per day' })
  const rows = within(table).getAllByRole('row').slice(1)
  expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
    ['Fri, Nov 27, 2026', '4'],
    ['Sat, Nov 28, 2026', '0'],
    ['Sun, Nov 29, 2026', '1234'],
  ])
})
