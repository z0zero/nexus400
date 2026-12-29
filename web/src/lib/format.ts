import type { Language } from '@/i18n/core'

const MONTHS: Record<Language, readonly string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  id: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'],
}

export const digitsOnly = (text: string): string => text.replace(/\D/g, '')

/** 001400000001 is shown as 001-400-000001. Anything that is not an account number is returned unchanged. */
export function formatAccountNo(accountNo: string): string {
  return /^\d{12}$/.test(accountNo) ? `${accountNo.slice(0, 3)}-${accountNo.slice(3, 6)}-${accountNo.slice(6)}` : accountNo
}

/** Business dates are calendar dates, so they are formatted from their text and never pass through a time zone. */
export function formatDate(isoDate: string, language: Language): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate)
  const month = match && MONTHS[language][Number(match[2]) - 1]
  return match && month ? `${Number(match[3])} ${month} ${match[1]}` : isoDate
}

/** Date without its year, for chart axes. */
export const formatDay = (isoDate: string, language: Language): string => formatDate(isoDate, language).replace(/ \d{4}$/, '')

const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000

/** Timestamps with an offset are moved to WIB. A timestamp without one is already WIB, as both databases return it. */
function jakartaText(timestamp: string): string {
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(timestamp)) return timestamp.replace(' ', 'T')
  const time = Date.parse(timestamp)
  return Number.isNaN(time) ? timestamp : new Date(time + JAKARTA_OFFSET_MS).toISOString()
}

/** The day of a moment, for example of a recorded run, in WIB as well. */
export const formatDayOf = (timestamp: string, language: Language): string => formatDate(jakartaText(timestamp), language)

export function formatTime(timestamp: string, withSeconds = false): string {
  const match = /T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(jakartaText(timestamp))
  if (!match) return timestamp
  return `${match[1]}:${match[2]}${withSeconds ? `:${match[3] ?? '00'}` : ''}`
}

export function formatDateTime(timestamp: string, language: Language): string {
  return `${formatDate(jakartaText(timestamp), language)}, ${formatTime(timestamp, true)} WIB`
}

/** Run times as they were recorded, in whole milliseconds. From one second on, tenths are enough. */
export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1) return '<1 ms'
  return milliseconds < 1000 ? `${milliseconds} ms` : `${Math.floor(milliseconds / 1000)},${Math.floor((milliseconds % 1000) / 100)} s`
}
