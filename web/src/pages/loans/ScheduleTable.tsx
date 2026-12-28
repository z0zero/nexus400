import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { formatDate } from '@/lib/format'
import { add, type Decimal } from '@/lib/money'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { StatusWord } from '@/ui/StatusWord'
import type { Instalment, PlannedInstalment } from './rules'
import styles from './Loans.module.css'

/** Status of an instalment in the words and symbols of the product. */
const LOOK = { PAID: 'POSTED', DUE: 'OPEN', SCHEDULED: 'DRAFT', CANCELLED: 'CLOSED' } as const

export type ScheduleRow = PlannedInstalment & { actual?: Instalment }

const sum = (rows: readonly ScheduleRow[], part: 'principal' | 'interest' | 'total'): Decimal => add(...rows.map((row) => row[part]))

/** The amortisation schedule. On a phone it stays a table that scrolls sideways, because the columns only make sense together. */
export function ScheduleTable({ rows }: { rows: readonly ScheduleRow[] }) {
  const t = useT(loans)
  const language = useLanguage()
  const posted = rows.some(({ actual }) => actual)
  const paid = rows.some(({ actual }) => actual?.paidOn)
  const idr = (value: Decimal) => <Money value={value} currency="IDR" />
  const columns: readonly Column<ScheduleRow>[] = [
    { id: 'number', header: t('col.number'), cell: ({ number }) => number },
    { id: 'date', header: t('col.date'), cell: ({ dueDate }) => <span className="nowrap">{formatDate(dueDate, language)}</span> },
    { id: 'instalment', header: t('col.instalment'), align: 'end', cell: ({ total }) => idr(total) },
    { id: 'interest', header: t('col.interest'), align: 'end', cell: ({ interest }) => idr(interest) },
    { id: 'principal', header: t('col.principal'), align: 'end', cell: ({ principal }) => idr(principal) },
    { id: 'balance', header: t('col.balance'), align: 'end', cell: ({ balance }) => idr(balance) },
    ...(posted ? ([{ id: 'status', header: t('col.state'), cell: ({ actual }) => actual && <span className="nowrap"><StatusWord code={LOOK[actual.status]} word={t(`part.${actual.status}`)} /></span> }] satisfies Column<ScheduleRow>[]) : []),
    ...(paid
      ? ([
          { id: 'penalty', header: t('col.penalty'), align: 'end', cell: ({ actual }) => actual?.penalty && idr(actual.penalty) },
          { id: 'paid', header: t('col.paid'), cell: ({ actual }) => actual?.paidOn && <span className="nowrap">{formatDate(actual.paidOn, language)}</span> },
          { id: 'reference', header: t('col.reference'), cell: ({ actual }) => actual?.paidReference && <Identifier value={actual.paidReference} to={`/journal/${actual.paidReference}`} /> },
        ] satisfies Column<ScheduleRow>[])
      : []),
  ]
  return (
    <div className={styles.schedule}>
      <LedgerTable
        caption={t('schedule.table')}
        columns={columns}
        rows={rows}
        rowKey={({ number }) => String(number)}
        rowName={({ number }) => String(number)}
        tabular
        footer={
          <tr>
            <th scope="row" colSpan={2}>
              {t('schedule.total')}
            </th>
            <td>{idr(sum(rows, 'total'))}</td>
            <td>{idr(sum(rows, 'interest'))}</td>
            <td>{idr(sum(rows, 'principal'))}</td>
            <td colSpan={columns.length - 5} />
          </tr>
        }
      />
    </div>
  )
}
