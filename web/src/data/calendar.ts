import calendar from '@contracts/catalog/calendar.json'
import { addDays, daysBetween } from '@/lib/dates'

/** Business days for explanations on screen. The engine decides which date is accepted. */
const holidays = new Map(calendar.holidays.map(({ date, name, kind }) => [date, { name, kind }]))

export type DayKind = 'BUSINESS' | 'WEEKEND' | 'NATIONAL' | 'COLLECTIVE'

export const coveredUntil: string = calendar.coverage.to

const A_MONDAY = '1970-01-05'
/** 0 is Monday and 6 is Sunday, the order of a printed calendar. */
export const weekdayOf = (date: string): number => ((daysBetween(A_MONDAY, date) % 7) + 7) % 7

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
