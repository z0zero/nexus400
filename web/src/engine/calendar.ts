/**
 * Calendar arithmetic on ISO dates (yyyy-MM-dd). Uses civil day numbers instead of Date,
 * so no time zone or daylight-saving rule can shift a business date.
 */
import calendar from '@contracts/catalog/calendar.json'

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const SUNDAY = 0
const SATURDAY = 6

const holidays: ReadonlyMap<string, string> = new Map(calendar.holidays.map((entry) => [entry.date, entry.name]))

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function split(date: string): [number, number, number] {
  const match = ISO_DATE.exec(date)
  if (!match) throw new RangeError(`Not an ISO date: ${date}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function join(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function isIsoDate(text: string): boolean {
  if (!ISO_DATE.test(text)) return false
  const [year, month, day] = split(text)
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

/** Days since 1970-01-01 in the proleptic Gregorian calendar. */
export function toDayNumber(date: string): number {
  const [year, month, day] = split(date)
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const yearOfEra = y - era * 400
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear
  return era * 146097 + dayOfEra - 719468
}

export function fromDayNumber(dayNumber: number): string {
  const z = dayNumber + 719468
  const era = Math.floor(z / 146097)
  const dayOfEra = z - era * 146097
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  )
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100))
  const shifted = Math.floor((5 * dayOfYear + 2) / 153)
  const month = shifted < 10 ? shifted + 3 : shifted - 9
  const day = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1
  return join(yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day)
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(toDayNumber(date) + days)
}

export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from)
}

/** Same day of the month `months` later, clamped to the end of a shorter month. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = split(date)
  const index = year * 12 + (month - 1) + months
  const targetYear = Math.floor(index / 12)
  const targetMonth = index - targetYear * 12 + 1
  return join(targetYear, targetMonth, Math.min(day, daysInMonth(targetYear, targetMonth)))
}

/** 0 is Sunday, 6 is Saturday. */
export function weekday(date: string): number {
  return (((toDayNumber(date) + 4) % 7) + 7) % 7
}

export function holidayName(date: string): string | null {
  return holidays.get(date) ?? null
}

export function isBusinessDay(date: string): boolean {
  const day = weekday(date)
  return day !== SUNDAY && day !== SATURDAY && !holidays.has(date)
}

export function nextBusinessDay(date: string): string {
  let candidate = addDays(date, 1)
  while (!isBusinessDay(candidate)) candidate = addDays(candidate, 1)
  return candidate
}

export function previousBusinessDay(date: string): string {
  let candidate = addDays(date, -1)
  while (!isBusinessDay(candidate)) candidate = addDays(candidate, -1)
  return candidate
}

export function isLastBusinessDayOfMonth(date: string): boolean {
  return isBusinessDay(date) && nextBusinessDay(date).slice(0, 7) !== date.slice(0, 7)
}

export function isLastBusinessDayOfYear(date: string): boolean {
  return isBusinessDay(date) && nextBusinessDay(date).slice(0, 4) !== date.slice(0, 4)
}
