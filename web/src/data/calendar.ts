import calendar from '@contracts/catalog/calendar.json'

/**
 * Business days for explanations on screen. The engine decides which date is accepted.
 * Dates are ISO text and all arithmetic is in UTC, so no time zone can move a business date.
 */
const DAY_MS = 86_400_000
const at = (date: string): number => Date.parse(`${date}T00:00:00Z`)
const holidays = new Map(calendar.holidays.map(({ date, name, kind }) => [date, { name, kind }]))

export type DayKind = 'BUSINESS' | 'WEEKEND' | 'NATIONAL' | 'COLLECTIVE'

export const coveredUntil: string = calendar.coverage.to

export const addDays = (date: string, days: number): string => new Date(at(date) + days * DAY_MS).toISOString().slice(0, 10)

/** 0 is Monday and 6 is Sunday, the order of a printed calendar. */
export const weekdayOf = (date: string): number => (new Date(at(date)).getUTCDay() + 6) % 7

/** A holiday is named even when it falls on a weekend. */
export const holidayOf = (date: string): string | undefined => holidays.get(date)?.name

export function dayKindOf(date: string): DayKind {
  const holiday = holidays.get(date)
  if (holiday) return holiday.kind as DayKind
  return weekdayOf(date) >= 5 ? 'WEEKEND' : 'BUSINESS'
}

export const isBusinessDay = (date: string): boolean => dayKindOf(date) === 'BUSINESS'

export function nextBusinessDay(date: string): string {
  let next = addDays(date, 1)
  while (!isBusinessDay(next)) next = addDays(next, 1)
  return next
}

/** All dates of the month a date lies in. */
export function daysOfMonth(date: string): readonly string[] {
  const first = `${date.slice(0, 7)}-01`
  const days = [first]
  for (let next = addDays(first, 1); next.startsWith(date.slice(0, 7)); next = addDays(next, 1)) days.push(next)
  return days
}

export const lastBusinessDayOfMonth = (date: string): string => daysOfMonth(date).findLast(isBusinessDay) ?? date
export const lastBusinessDayOfYear = (date: string): string => lastBusinessDayOfMonth(`${date.slice(0, 4)}-12-01`)
