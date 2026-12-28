// @vitest-environment node
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  addDays, addMonths, daysBetween, fromDayNumber, holidayName, isBusinessDay, isIsoDate, isLastBusinessDayOfMonth, isLastBusinessDayOfYear, nextBusinessDay, previousBusinessDay, toDayNumber, weekday,
} from '@/engine/calendar'

const dates = fc.integer({ min: -200000, max: 200000 })

describe('calendar', () => {
  it('counts days from 1970-01-01', () => {
    expect(toDayNumber('1970-01-01')).toBe(0)
    expect(toDayNumber('2000-03-01')).toBe(11017)
    expect(fromDayNumber(-1)).toBe('1969-12-31')
    expect(weekday('2026-01-30')).toBe(5)
  })

  it.each([['2026-01-31', 1, '2026-02-28'], ['2028-01-31', 1, '2028-02-29'], ['2026-01-30', 3, '2026-04-30'], ['2026-12-31', 2, '2027-02-28'], ['2026-01-02', 12, '2027-01-02'], ['2026-03-31', -1, '2026-02-28']])('adds months to %s, %i gives %s', (from, months, expected) => {
    expect(addMonths(from, months)).toBe(expected)
  })

  it.each([['2026-02-29', false], ['2028-02-29', true], ['2026-13-01', false], ['2026-00-10', false], ['2026-04-31', false], ['2026-1-1', false], ['20260101', false]])('checks %s', (text, valid) => {
    expect(isIsoDate(text)).toBe(valid)
  })

  it('skips weekends, national holidays and collective leave', () => {
    expect(nextBusinessDay('2026-01-30')).toBe('2026-02-02')
    expect(nextBusinessDay('2026-02-13')).toBe('2026-02-18') // weekend, collective leave, Lunar New Year
    expect(nextBusinessDay('2026-03-17')).toBe('2026-03-25')
    expect(previousBusinessDay('2026-02-02')).toBe('2026-01-30')
    expect(isBusinessDay('2026-12-25')).toBe(false)
    expect(holidayName('2026-12-25')).toBe('Christmas Day')
    expect(holidayName('2026-12-28')).toBeNull()
  })

  it('finds period ends by business day', () => {
    expect(isLastBusinessDayOfMonth('2026-01-30')).toBe(true)
    expect(isLastBusinessDayOfMonth('2026-01-29')).toBe(false)
    expect(isLastBusinessDayOfMonth('2026-01-31')).toBe(false)
    expect(isLastBusinessDayOfYear('2026-12-31')).toBe(true)
    expect(isLastBusinessDayOfYear('2026-01-30')).toBe(false)
  })

  it('agrees with UTC dates and is reversible', async () => {
    await fc.assert(fc.property(dates, (day) => {
      const iso = fromDayNumber(day)
      expect(toDayNumber(iso)).toBe(day)
      expect(iso).toBe(new Date(day * 86_400_000).toISOString().slice(0, 10))
      expect(weekday(iso)).toBe(new Date(day * 86_400_000).getUTCDay())
      expect(daysBetween(iso, addDays(iso, 45))).toBe(45)
    }))
  })
})
