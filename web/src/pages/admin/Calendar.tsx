import catalogue from '@contracts/catalog/calendar.json'
import { coveredUntil, dayKindOf, daysOfMonth, holidayOf, lastBusinessDayOfMonth, weekdayOf } from '@/data/calendar'
import { addDays } from '@/lib/dates'
import { useRead } from '@/data/query'
import { admin } from '@/i18n/admin.id'
import { useLanguage, useT, type Language } from '@/i18n/core'
import { formatDate, formatDay } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { Button } from '@/ui/Button'
import { cx } from '@/ui/cx'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Section } from '@/ui/Sheet'
import { Segments } from '@/ui/Tabs'
import styles from './Admin.module.css'

type Holiday = (typeof catalogue.holidays)[number]
const LOCALE: Record<Language, string> = { en: 'en-GB', id: 'id-ID' }
const FIRST_MONTH = catalogue.coverage.from.slice(0, 7)
const LAST_MONTH = coveredUntil.slice(0, 7)
const YEARS = [...new Set(catalogue.holidays.map(({ date }) => date.slice(0, 4)))]

/** Calendar words from the browser, always for a date in UTC, so that no time zone moves it. */
const spoken = (date: string, language: Language, parts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE[language], { ...parts, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))

const weeksOf = (days: readonly string[]): readonly (readonly (string | undefined)[])[] => {
  const cells = [...Array.from({ length: weekdayOf(days[0]!) }, () => undefined), ...days]
  return Array.from({ length: Math.ceil(cells.length / 7) }, (_, week) => Array.from({ length: 7 }, (_unused, day) => cells[week * 7 + day]))
}

function useHolidayName() {
  const t = useT(admin)
  return (name: string) => t(`holiday.${name}` as 'holiday.Nyepi')
}

function MonthGrid({ month, today }: { month: string; today: string | undefined }) {
  const t = useT(admin)
  const language = useLanguage()
  const holidayName = useHolidayName()
  const days = daysOfMonth(`${month}-01`)
  const last = lastBusinessDayOfMonth(`${month}-01`)
  const meanings = (date: string): readonly string[] => [
    ...(date === today ? [t('month.today')] : []),
    ...(date === last ? [t('month.last')] : []),
    ...(holidayOf(date) ? [holidayName(holidayOf(date)!)] : []),
  ]
  return (
    <div className={styles.month}>
      <table className={styles.grid}>
        <caption className="visually-hidden">{spoken(`${month}-01`, language, { month: 'long', year: 'numeric' })}</caption>
        <thead>
          <tr>
            {/* 5 January 2026 is a Monday. */}
            {Array.from({ length: 7 }, (_, day) => addDays('2026-01-05', day)).map((date) => (
              <th key={date} scope="col">
                {spoken(date, language, { weekday: 'short' })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(days).map((week, index) => (
            <tr key={index}>
              {week.map((date, day) =>
                date ? (
                  <td key={date} className={cx(dayKindOf(date) !== 'BUSINESS' && styles.closed, holidayOf(date) !== undefined && styles.holiday, date === last && styles.last, date === today && styles.today)}>
                    {Number(date.slice(8))}
                    {dayKindOf(date) !== 'BUSINESS' && <span className="visually-hidden">, {t('month.closed')}</span>}
                  </td>
                ) : (
                  <td key={day} className={styles.empty} />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <ul className={styles.meanings} aria-label={t('month.others')}>
          {days
            .filter((date) => meanings(date).length > 0)
            .map((date) => (
              <li key={date}>
                <strong className="nowrap">{formatDay(date, language)}</strong>
                <span>{meanings(date).join('. ')}</span>
              </li>
            ))}
        </ul>
        {!days.some(holidayOf) && <p className={styles.note}>{t('month.none')}</p>}
        <p className={styles.note}>{t('month.note')}</p>
      </div>
    </div>
  )
}

/** Business days decide when the bank opens, when a batch runs and how many days of interest accrue. */
export function Calendar() {
  const t = useT(admin)
  const language = useLanguage()
  const holidayName = useHolidayName()
  const [state, setState] = useQueryState()
  const { data: day } = useRead('system/business-day', {})
  const chosen = state.month ?? day?.businessDate.slice(0, 7) ?? FIRST_MONTH
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(chosen) && chosen >= FIRST_MONTH && chosen <= LAST_MONTH ? chosen : FIRST_MONTH
  const year = state.year && YEARS.includes(state.year) ? state.year : YEARS[0]!
  const [previous, next] = [addDays(`${month}-01`, -1).slice(0, 7), addDays(`${month}-28`, 7).slice(0, 7)]
  const columns: readonly Column<Holiday>[] = [
    { id: 'date', header: t('col.date'), slot: 'metaEnd', cell: ({ date }) => <span className="nowrap">{formatDate(date, language)}</span> },
    { id: 'weekday', header: t('col.weekday'), slot: 'meta', cell: ({ date }) => spoken(date, language, { weekday: 'long' }) },
    { id: 'name', header: t('col.name'), slot: 'primary', cell: ({ name }) => <strong>{holidayName(name)}</strong> },
  ]
  return (
    <>
      <Section title={t('month')}>
        <div className={styles.monthBar}>
          <Button onClick={() => setState({ month: previous })} disabled={previous < FIRST_MONTH} aria-label={t('month.previous')}>
            {t('month.previous.short')}
          </Button>
          <strong aria-live="polite">{spoken(`${month}-01`, language, { month: 'long', year: 'numeric' })}</strong>
          <Button onClick={() => setState({ month: next })} disabled={next > LAST_MONTH} aria-label={t('month.next')}>
            {t('month.next.short')}
          </Button>
        </div>
        <MonthGrid month={month} today={day?.businessDate} />
      </Section>
      <Section title={t('holidays')} note={t('holidays.note', { date: formatDate(coveredUntil, language) })} actions={<Segments label={t('holidays.year')} value={year} options={YEARS.map((value) => ({ value, label: value }))} onChange={(value) => setState({ year: value })} />} flush>
        <LedgerTable caption={t('holidays')} columns={columns} rows={catalogue.holidays.filter(({ date }) => date.startsWith(year))} rowKey={({ date }) => date} rowName={({ date }) => formatDate(date, language)} />
      </Section>
    </>
  )
}
