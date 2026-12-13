import { describe, expect, it } from 'vitest'
import { parseDateOnly, toDateOnly, todayUtc, workingDays } from '../lib/dates'

describe('dates', () => {
  it('round-trips date-only strings', () => {
    expect(toDateOnly(parseDateOnly('2026-12-31'))).toBe('2026-12-31')
  })
  it('rejects impossible dates', () => {
    expect(() => parseDateOnly('2026-02-30')).toThrow()
    expect(() => parseDateOnly('31/12/2026')).toThrow()
  })
  it('counts Monday–Friday inclusive', () => {
    // Mon 14 Dec 2026 – Sun 20 Dec 2026
    expect(workingDays(parseDateOnly('2026-12-14'), parseDateOnly('2026-12-20'))).toBe(5)
    expect(workingDays(parseDateOnly('2026-12-19'), parseDateOnly('2026-12-20'))).toBe(0)
    expect(workingDays(parseDateOnly('2026-12-15'), parseDateOnly('2026-12-15'))).toBe(1)
    expect(workingDays(parseDateOnly('2026-12-16'), parseDateOnly('2026-12-15'))).toBe(0)
  })
  it('uses the given time zone for today', () => {
    const now = new Date('2026-12-14T03:00:00Z') // still 13 Dec in Los Angeles
    expect(toDateOnly(todayUtc('America/Los_Angeles', now))).toBe('2026-12-13')
    expect(toDateOnly(todayUtc('UTC', now))).toBe('2026-12-14')
  })
})
