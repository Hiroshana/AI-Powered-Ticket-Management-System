import { describe, expect, test } from 'bun:test'
import { formatDay, formatDuration } from './dashboard.ts'

describe('formatDuration', () => {
  test.each([
    [null, '—'],
    [0, '< 1m'],
    [59, '< 1m'],
    [60, '1m'],
    [45 * 60 + 30, '45m'],
    [3600, '1h'],
    [3 * 3600 + 20 * 60, '3h 20m'],
    [86_400, '1d'],
    [2 * 86_400 + 4 * 3600 + 59 * 60, '2d 4h'],
  ] as const)('%p seconds → %p', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })
})

describe('formatDay', () => {
  test('formats a UTC day the same in every time zone', () => {
    expect(formatDay('2026-11-01')).toBe('Nov 1')
    expect(formatDay('2026-11-29', 'long')).toBe('Sun, Nov 29, 2026')
  })
})
