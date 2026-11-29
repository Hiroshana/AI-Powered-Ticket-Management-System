import { isAxiosError } from 'axios'

// User-facing message for a failed API request: the server's `{ error }` for
// 4xx responses, a generic message otherwise.
export function apiErrorMessage(error: unknown) {
  if (isAxiosError<{ error?: string }>(error)) {
    if (!error.response) {
      return 'Could not reach the server. Check your connection and try again.'
    }
    if (error.response.status < 500 && error.response.data?.error) {
      return error.response.data.error
    }
  }
  return 'Something went wrong. Please try again.'
}

// Message for a failed AI request (reply polish, ticket summary): their 502
// (the AI call failed) and 503 (not configured) carry messages meant for the
// agent; everything else gets the usual message.
export function aiErrorMessage(error: unknown) {
  if (isAxiosError<{ error?: string }>(error)) {
    const status = error.response?.status
    const message = error.response?.data?.error
    if ((status === 502 || status === 503) && message) return message
  }
  return apiErrorMessage(error)
}
