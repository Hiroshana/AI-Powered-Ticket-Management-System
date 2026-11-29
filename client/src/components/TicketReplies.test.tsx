import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios'
import { api } from '@/lib/api'
import type { TicketReply } from '@/lib/tickets'
import TicketReplies from './TicketReplies.tsx'

const ok = (data: unknown) => Promise.resolve({ data } as AxiosResponse)

const created: TicketReply = {
  id: 7,
  body: 'Thanks',
  createdAt: '2026-11-23T09:00:00.000Z',
  author: { id: 'u2', name: 'Alan Agent' },
  fromAi: false,
}

const getSpy = spyOn(api, 'get')
const postSpy = spyOn(api, 'post')

afterEach(() => {
  getSpy.mockReset()
  postSpy.mockReset()
})

// A promise the test settles itself, to check the button while a request is pending.
function deferred() {
  let resolve!: (value: AxiosResponse) => void
  const promise = new Promise<AxiosResponse>((r) => (resolve = r))
  return { promise, resolve }
}

async function renderReplies() {
  getSpy.mockReturnValue(ok({ replies: [] }))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TicketReplies ticketId={42} />
    </QueryClientProvider>,
  )
  await screen.findByText('No replies yet.')
  return {
    textbox: screen.getByRole('textbox', { name: 'New reply' }),
    send: screen.getByRole('button', { name: 'Send reply' }),
    user: userEvent.setup(),
  }
}

describe('TicketReplies "Send reply" button', () => {
  test('is disabled while the draft is empty', async () => {
    const { send } = await renderReplies()
    expect(send).toBeDisabled()
  })

  test('stays disabled for a whitespace-only draft, and Ctrl+Enter sends nothing', async () => {
    const { textbox, send, user } = await renderReplies()

    await user.type(textbox, '   {Enter}  ')
    expect(send).toBeDisabled()

    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(postSpy).not.toHaveBeenCalled()
  })

  test('is enabled once the draft has text', async () => {
    const { textbox, send, user } = await renderReplies()

    await user.type(textbox, 'H')
    expect(send).toBeEnabled()
  })

  test('is disabled again when the draft is cleared', async () => {
    const { textbox, send, user } = await renderReplies()

    await user.type(textbox, 'Hello')
    expect(send).toBeEnabled()
    await user.clear(textbox)
    expect(send).toBeDisabled()
  })

  test('is disabled while sending and after the form resets', async () => {
    const { textbox, send, user } = await renderReplies()
    const request = deferred()
    postSpy.mockReturnValue(request.promise)

    await user.type(textbox, 'Thanks')
    await user.click(send)
    expect(await screen.findByRole('button', { name: 'Sending…' })).toBeDisabled()

    request.resolve({ data: created } as AxiosResponse)
    await waitFor(() => expect(textbox).toHaveValue(''))
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeDisabled()
  })

  test('stays enabled when sending fails, so the kept draft can be retried', async () => {
    const { textbox, send, user } = await renderReplies()
    const response = {
      status: 500,
      data: {},
      headers: {},
      statusText: '',
      config: { headers: new AxiosHeaders() },
    }
    postSpy.mockImplementation(() =>
      Promise.reject(new AxiosError('Server error', '500', undefined, undefined, response)),
    )

    await user.type(textbox, 'Hello')
    await user.click(send)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(textbox).toHaveValue('Hello')
    expect(screen.getByRole('button', { name: 'Send reply' })).toBeEnabled()
  })

  test('is disabled while polishing and enabled again with the polished text', async () => {
    const { textbox, send, user } = await renderReplies()
    const request = deferred()
    postSpy.mockReturnValue(request.promise)

    await user.type(textbox, 'we have fix')
    await user.click(screen.getByRole('button', { name: 'Polish' }))
    expect(await screen.findByRole('button', { name: 'Polishing…' })).toBeDisabled()
    expect(send).toBeDisabled()

    request.resolve({ data: { body: 'Hi Sam,\n\nWe have fixed the issue.' } } as AxiosResponse)
    await waitFor(() => expect(textbox).toHaveValue('Hi Sam,\n\nWe have fixed the issue.'))
    expect(send).toBeEnabled()
  })
})
