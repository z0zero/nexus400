import { isBusinessDay } from '@/data/calendar'
import { readAll, useCollected } from '@/data/collect'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { reports } from '@/i18n/reports.id'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage } from '@/lib/dock'
import { formatDate, formatTime } from '@/lib/format'
import { formatDecimal, formatMoney, isZero } from '@/lib/money'
import { navigate } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { JournalTable } from '@/pages/journal/JournalTable'
import { Button } from '@/ui/Button'
import { channelColour } from '@/ui/charts/series'
import { StackedBar } from '@/ui/charts/StackedBar'
import { TotalRow } from '@/ui/keyColumns'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { Section } from '@/ui/Sheet'
import { EmptyState, Notice, Ready } from '@/ui/States'
import { DateBranchFilters, ReportPage, useScope, useScopeText } from './ReportPage'
import { MOST_JOURNALS, readDay, type DayTotals, type Volume } from './rules'
import styles from './Reports.module.css'

const SIZE = 25
const count = (value: number) => formatDecimal(String(value), 0)

/** One amount per currency, because different currencies never add up. */
const Amounts = ({ values }: Pick<Volume, 'values'>) => (
  <span className={styles.amounts}>
    {values.map(({ currency, amount }) => (
      <span key={currency}>
        {formatMoney(amount, currency)} <span className="help">{currency}</span>
      </span>
    ))}
  </span>
)

function Totals({ day, type, onType }: { day: DayTotals; type: string | undefined; onType: (type: string | undefined) => void }) {
  const t = useT(reports)
  const name = useNames()
  const narrow = useMedia(NARROW)
  const columns: readonly Column<DayTotals['byType'][number]>[] = [
    { id: 'type', header: t('day.type'), slot: 'primary', cell: ({ txnCode }) => <button type="button" className={styles.pick} aria-pressed={txnCode === type} onClick={() => onType(txnCode === type ? undefined : txnCode)}>{name('txn', txnCode)}</button> },
    ...(narrow ? [] : ([{ id: 'code', header: t('day.code'), cell: ({ txnCode }) => <span className="mono">{txnCode}</span> }] satisfies Column<DayTotals['byType'][number]>[])),
    { id: 'count', header: t('day.count'), align: 'end', cell: ({ journalCount }) => count(journalCount) },
    { id: 'amount', header: t('day.amounts'), align: 'end', slot: 'amount', cell: ({ values }) => <Amounts values={values} /> },
  ]
  const channels = day.byChannel.flatMap(({ channel, values }) => {
    const amount = values.find(({ currency }) => currency === 'IDR')?.amount
    return amount && !isZero(amount) ? [{ id: channel, label: name('channel', channel), value: amount, colour: channelColour(channel) }] : []
  })
  return (
    <>
      <Section title={t('day.types')} note={t('day.types.note')} flush>
        <div className={styles.totalled}>
          <LedgerTable
            caption={t('day.types.table')}
            columns={columns}
            rows={day.byType}
            rowKey={({ txnCode }) => txnCode}
            rowName={({ txnCode }) => name('txn', txnCode)}
            onOpen={({ txnCode }) => onType(txnCode === type ? undefined : txnCode)}
            currentKey={type}
            tabular
            footer={<TotalRow label={t('total')} columns={columns} totals={{ count: count(day.count), amount: <Amounts values={day.values} /> }} />}
          />
        </div>
      </Section>
      {channels.length > 0 && (
        <Section title={t('day.channels')} note={t('day.channels.note')}>
          <StackedBar label={t('day.channels')} currency="IDR" parts={channels} />
        </Section>
      )}
    </>
  )
}

export default function DayPage() {
  const t = useT(reports)
  const name = useNames()
  const language = useLanguage()
  const remark = useRemark()
  const scopeText = useScopeText()
  const { client } = useBank()
  const { filters, setFilters, today, branch, date } = useScope()
  const page = Number(filters.page) || 0
  const type = filters.type
  const totals = useCollected('day', { businessDate: filters.date, branch }, readDay)
  const scope = { businessDate: date, branch, txnCode: type as never }
  const journals = useRead('journals', { ...scope, page, size: SIZE }, { when: date !== '', keepPrevious: true })
  const day = totals.data

  usePageMessage(day && date ? { text: t('day.message', { count: 'tooMany' in day ? day.tooMany : day.count, date: formatDate(date, language) }) } : undefined)

  const file = async (): Promise<CsvRow[]> => [
    [t('ageing.journal'), t('day.time'), t('branch.column'), t('day.type'), t('day.channel'), t('currency'), t('amount'), t('day.narrative')],
    ...(await readAll(client, 'journals', scope)).map((row) => [row.reference, formatTime(row.postedAt), row.originBranch, name('txn', row.txnCode), name('channel', row.channel), row.currency, row.amount, remark(row)]),
  ]
  const list = journals.data
  return (
    <ReportPage id="day" scope={date && scopeText({ to: date, branch })} busy={totals.fetching || journals.fetching} file={day && { name: [t('day.file'), date, branch, type], rows: file }} filters={<DateBranchFilters id="day" />}>
      <Ready query={totals} permission="journal:read">
        {(answer) =>
          'tooMany' in answer ? (
            <Notice title={t('day.tooMany', { count: count(answer.tooMany) })}>
              <p>{t('day.tooManyBody', { limit: count(MOST_JOURNALS) })}</p>
            </Notice>
          ) : answer.count === 0 ? (
            <EmptyState title={t('day.none')}>{t(date && !isBusinessDay(date) ? 'day.none.closed' : date === today && !branch ? 'day.none.today' : 'day.none.other')}</EmptyState>
          ) : (
            <Totals day={answer} type={type} onType={(next) => setFilters({ type: next, page: undefined })} />
          )
        }
      </Ready>
      {list && list.total > 0 && (
        <Section
          title={t('day.journals')}
          note={type ? t('day.journals.type', { count: list.total, type: name('txn', type) }) : t('day.journals.all', { count: list.total })}
          actions={type && <Button onClick={() => setFilters({ type: undefined, page: undefined })}>{t('day.every')}</Button>}
          flush
        >
          <JournalTable rows={list.items} timeOnly onOpen={({ reference }) => navigate(`/journal/${reference}`)} />
          <Pagination page={page} size={SIZE} total={list.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
        </Section>
      )}
    </ReportPage>
  )
}
