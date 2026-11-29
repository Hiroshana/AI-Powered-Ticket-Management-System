import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios'
import { api } from '@/lib/api'
import TicketSummary from './TicketSummary.tsx'

const ok = (data: unknown) => Promise.resolve({ data } as AxiosResponse)
const fail = (status: number, error?: string) => {
  const response = {
    status,
    data: error ? { error } : {},
    headers: {},
    statusText: '',
    config: { headers: new AxiosHeaders() },
  }
  return Promise.reject(new AxiosError(`Request failed with status code ${status}`, String(status), undefined, undefined, response))
}

const postSpy = spyOn(api, 'post')

afterEach(() => postSpy.mockReset())

function renderSummary() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TicketSummary ticketId={42} />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

describe('TicketSummary', () => {
  test('shows only the Summarize button until it is clicked', () => {
    renderSummary()
    expect(screen.getByRole('button', { name: 'Summarize' })).toBeEnabled()
    expect(screen.queryByText('Summary')).not.toBeInTheDocument()
    expect(postSpy).not.toHaveBeenCalled()
  })

  test('requests a summary and shows it', async () => {
    let resolve!: (value: AxiosResponse) => void
    postSpy.mockReturnValue(new Promise<AxiosResponse>((r) => (resolve = r)))
    const user = renderSummary()

    await user.click(screen.getByRole('button', { name: 'Summarize' }))
    expect(postSpy).toHaveBeenCalledWith('/tickets/42/summary')
    expect(screen.getByRole('button', { name: 'Summarizing…' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Generating summary…')

    resolve({ data: { summary: 'Sam was charged twice.\n- Refund issued.' } } as AxiosResponse)
    // Line breaks are kept in the DOM (whitespace-pre-wrap); getByText collapses them.
    const text = await screen.findByText('Sam was charged twice. - Refund issued.')
    expect(text.textContent).toBe('Sam was charged twice.\n- Refund issued.')
    expect(screen.getByText('Summary')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Summarize' })).toBeEnabled()
  })

  test('generates a new summary on every click', async () => {
    postSpy
      .mockReturnValueOnce(ok({ summary: 'First summary' }))
      .mockReturnValueOnce(ok({ summary: 'Second summary' }))
    const user = renderSummary()

    await user.click(screen.getByRole('button', { name: 'Summarize' }))
    expect(await screen.findByText('First summary')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Summarize' }))
    expect(await screen.findByText('Second summary')).toBeInTheDocument()
    expect(screen.queryByText('First summary')).not.toBeInTheDocument()
    expect(postSpy).toHaveBeenCalledTimes(2)
  })

  test.each([
    [502, 'Could not summarize the ticket. Please try again.'],
    [503, 'AI summaries are not configured'],
  ])('shows the server message for a %i', async (status, message) => {
    postSpy.mockImplementation(() => fail(status, message))
    const user = renderSummary()

    await user.click(screen.getByRole('button', { name: 'Summarize' }))
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Summarize' })).toBeEnabled()
  })

  test('a failed retry replaces the old summary with the error', async () => {
    postSpy.mockReturnValueOnce(ok({ summary: 'Old summary' })).mockImplementationOnce(() => fail(500))
    const user = renderSummary()

    await user.click(screen.getByRole('button', { name: 'Summarize' }))
    expect(await screen.findByText('Old summary')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Summarize' }))
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument()
    expect(screen.queryByText('Old summary')).not.toBeInTheDocument()
  })
})
