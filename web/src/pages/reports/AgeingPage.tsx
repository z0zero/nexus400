import { useCollected } from '@/data/collect'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { reconciliation } from '@/i18n/reconciliation.id'
import { reports } from '@/i18n/reports.id'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { add, formatMoney, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useDetail } from '@/pages/reconciliation/useDetail'
import { LinkButton } from '@/ui/Button'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Section } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { ReportPage } from './ReportPage'
import { ageOf, ageRows, readOpenItems, type AgeRow, type ExceptionItem, type SuspenseItem } from './rules'
import styles from './Reports.module.css'

const NOTHING = {}

/** Open items can be in any currency, so each amount names its own. */
function InCurrency({ amount, currency }: { amount: Decimal; currency: string }) {
  return (
    <>
      <Money value={amount} currency={currency} /> <span className="help">{currency}</span>
    </>
  )
}

/** An item of today has no age yet. It carries the name of its age group instead. */
function Age({ days }: { days: number }) {
  const t = useT(reports)
  return <strong className="nowrap">{days === 0 ? t('ageing.bucket.TODAY') : t('ageing.days', { count: days })}</strong>
}

function Suspense({ rows, today }: { rows: readonly SuspenseItem[]; today: string }) {
  const t = useT(reports)
  const text = useText()
  const language = useLanguage()
  const { can } = useSession()
  const columns: readonly Column<SuspenseItem>[] = [
    { id: 'age', header: t('ageing.age'), slot: 'status', cell: (row) => <Age days={ageOf(row.businessDate, today)} /> },
    { id: 'item', header: t('ageing.item'), slot: 'metaEnd', cell: ({ suspenseId }) => <span className="mono nowrap">{suspenseId}</span> },
    { id: 'opened', header: t('ageing.opened'), slot: 'meta', cell: (row) => <span className="nowrap">{formatDate(row.businessDate, language)}</span> },
    { id: 'from', header: t('ageing.from'), slot: 'primary', cell: ({ senderName }) => senderName },
    { id: 'for', header: t('ageing.for'), cell: ({ toAccountNo }) => <span className="mono nowrap">{formatAccountNo(toAccountNo)}</span> },
    { id: 'why', header: t('ageing.why'), cell: ({ reason }) => text(errorText(reason)) },
    { id: 'journal', header: t('ageing.journal'), cell: ({ reference }) => <Identifier value={reference} to={can('journal:read') ? `/journal/${reference}` : undefined} /> },
    { id: 'amount', header: t('amount'), align: 'end', slot: 'amount', cell: ({ amount, currency }) => <InCurrency amount={amount} currency={currency} /> },
  ]
  return (
    <Section title={t('ageing.suspense')} note={t('ageing.suspense.note')} flush={rows.length > 0}>
      {rows.length === 0 ? <p>{t('ageing.suspense.none')}</p> : <LedgerTable caption={t('ageing.suspense')} columns={columns} rows={rows} rowKey={({ suspenseId }) => suspenseId} rowName={({ suspenseId }) => suspenseId} />}
    </Section>
  )
}

function Exceptions({ rows, today }: { rows: readonly ExceptionItem[]; today: string }) {
  const t = useT(reports)
  const check = useT(reconciliation)
  const language = useLanguage()
  const detailOf = useDetail()
  const columns: readonly Column<ExceptionItem>[] = [
    { id: 'age', header: t('ageing.age'), slot: 'status', cell: (row) => <Age days={ageOf(row.businessDate, today)} /> },
    { id: 'item', header: t('ageing.item'), slot: 'metaEnd', cell: ({ exceptionId }) => <Identifier value={exceptionId} to={`/reconciliation?exception=${exceptionId}`} /> },
    { id: 'opened', header: t('ageing.opened'), slot: 'meta', cell: (row) => <span className="nowrap">{formatDate(row.businessDate, language)}</span> },
    { id: 'type', header: t('ageing.type'), slot: 'primary', cell: ({ type }) => check(`check.${type}`) },
    { id: 'detail', header: t('ageing.detail'), cell: ({ detail, sourceRef }) => detailOf(detail, sourceRef) },
    { id: 'amount', header: t('amount'), align: 'end', slot: 'amount', cell: ({ amount, currency }) => amount !== null && <InCurrency amount={amount} currency={currency ?? 'IDR'} /> },
  ]
  return (
    <Section title={t('ageing.exceptions')} note={t('ageing.exceptions.note')} actions={<LinkButton to="/reconciliation">{t('ageing.exceptions.open')}</LinkButton>} flush={rows.length > 0}>
      {rows.length === 0 ? (
        <p>{t('ageing.exceptions.none')}</p>
      ) : (
        <LedgerTable caption={t('ageing.exceptions')} columns={columns} rows={rows} rowKey={({ exceptionId }) => exceptionId} rowName={({ exceptionId }) => exceptionId} onOpen={({ exceptionId }) => navigate(`/reconciliation?exception=${exceptionId}`)} />
      )}
    </Section>
  )
}

export default function AgeingPage() {
  const t = useT(reports)
  const check = useT(reconciliation)
  const text = useText()
  const detailOf = useDetail()
  const language = useLanguage()
  const { data: day } = useRead('system/business-day', {})
  const query = useCollected('open items', NOTHING, readOpenItems)
  const today = day?.businessDate ?? ''
  const { suspense = [], exceptions = [] } = query.data ?? {}
  const rows = ageRows(suspense, exceptions, today)
  const oldest = Math.max(0, ...[...suspense, ...exceptions].map((item) => ageOf(item.businessDate, today)))
  const count = suspense.length + exceptions.length

  usePageMessage(query.data && day && (count === 0 ? { text: t('ageing.message.none'), tone: 'ok' } : { text: t(oldest === 0 ? 'ageing.message.today' : 'ageing.message', { suspense: suspense.length, exceptions: exceptions.length, days: oldest }), tone: 'wait' }))

  const columns: readonly Column<AgeRow>[] = [
    { id: 'bucket', header: t('ageing.age'), slot: 'primary', cell: ({ bucket }) => t(`ageing.bucket.${bucket}`) },
    { id: 'suspense', header: t('ageing.suspense'), align: 'end', cell: (row) => row.suspense },
    { id: 'exceptions', header: t('ageing.exceptions'), align: 'end', cell: (row) => row.exceptions },
    { id: 'amount', header: t('ageing.suspense.amount'), align: 'end', slot: 'amount', cell: ({ amount }) => formatMoney(amount, 'IDR') },
  ]
  const file = (): CsvRow[] => [
    [t('ageing.type'), t('ageing.item'), t('ageing.opened'), t('ageing.age'), t('currency'), t('amount'), t('ageing.journal'), t('ageing.detail')],
    ...suspense.map((row) => [t('ageing.suspense'), row.suspenseId, row.businessDate, ageOf(row.businessDate, today), row.currency, row.amount, row.reference, `${row.senderName}, ${row.toAccountNo}, ${text(errorText(row.reason))}`]),
    ...exceptions.map((row) => [check(`check.${row.type}`), row.exceptionId, row.businessDate, ageOf(row.businessDate, today), row.currency, row.amount, '', detailOf(row.detail, row.sourceRef)]),
  ]
  return (
    <ReportPage id="ageing" scope={today && t('ageing.sub', { date: formatDate(today, language) })} busy={query.fetching} file={query.data && { name: [t('ageing.file'), today], rows: file }}>
      <Ready query={query} permission="recon:read">
        {() => (
          <>
            {count > 0 && (
              <Section title={t('ageing.summary')} flush>
                <div className={styles.totalled}>
                  <LedgerTable
                    caption={t('ageing.table')}
                    columns={columns}
                    rows={rows}
                    rowKey={({ bucket }) => bucket}
                    rowName={({ bucket }) => t(`ageing.bucket.${bucket}`)}
                    tabular
                    footer={
                      <tr>
                        <th scope="row">{t('total')}</th>
                        <td>{suspense.length}</td>
                        <td>{exceptions.length}</td>
                        <td>{formatMoney(add('0.00', ...rows.map(({ amount }) => amount)), 'IDR')}</td>
                      </tr>
                    }
                  />
                </div>
              </Section>
            )}
            <Suspense rows={suspense} today={today} />
            <Exceptions rows={exceptions} today={today} />
          </>
        )}
      </Ready>
    </ReportPage>
  )
}
