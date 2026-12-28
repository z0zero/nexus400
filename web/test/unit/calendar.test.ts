import { expect, it } from 'vitest'
import { dayKindOf, daysOfMonth, holidayOf, isBusinessDay, lastBusinessDayOfMonth, lastBusinessDayOfYear, nextBusinessDay, weekdayOf } from '@/data/calendar'
import * as engine from '@/engine/calendar'
import { addDays, addMonths, daysBetween, isIsoDate } from '@/lib/dates'

it('agrees with the engine on every covered date', () => {
  for (let date = '2026-01-01'; date <= '2027-12-31'; date = addDays(date, 1)) {
    expect([date, isIsoDate(date), daysBetween('2026-01-01', date), addMonths(date, 1), addMonths(date, -13)]).toEqual([date, true, engine.daysBetween('2026-01-01', date), engine.addMonths(date, 1), engine.addMonths(date, -13)])
    expect([date, isBusinessDay(date), nextBusinessDay(date)]).toEqual([date, engine.isBusinessDay(date), engine.nextBusinessDay(date)])
    expect([date, isBusinessDay(date) && lastBusinessDayOfMonth(date) === date]).toEqual([date, engine.isLastBusinessDayOfMonth(date)])
    expect([date, isBusinessDay(date) && lastBusinessDayOfYear(date) === date]).toEqual([date, engine.isLastBusinessDayOfYear(date)])
  }
})

it('names the days a branch would ask about', () => {
  expect(weekdayOf('2026-01-30')).toBe(4)
  expect(nextBusinessDay('2026-01-30')).toBe('2026-02-02')
  // 27 March 2026 is a Friday after the Idulfitri leave, 31 March a Tuesday.
  expect(lastBusinessDayOfMonth('2026-03-05')).toBe('2026-03-31')
  // May ends on a Sunday that is also Vesak, and the 27th and 28th are holidays.
  expect(lastBusinessDayOfMonth('2026-05-04')).toBe('2026-05-29')
  expect(lastBusinessDayOfYear('2026-01-30')).toBe('2026-12-31')
  expect([dayKindOf('2026-01-31'), dayKindOf('2026-01-16'), dayKindOf('2026-02-16')]).toEqual(['WEEKEND', 'NATIONAL', 'COLLECTIVE'])
  expect(holidayOf('2026-03-21')).toBe('Idulfitri')
  expect(daysOfMonth('2028-02-10')).toHaveLength(29)
})
