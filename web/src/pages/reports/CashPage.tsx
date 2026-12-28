import { byCurrency, ledgerPath, yearStart } from '@/data/books'
import type { DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { reports } from '@/i18n/reports.id'
import { useNames } from '@/i18n/useNames'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { add, formatMoney, formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'
import { href } from '@/lib/router'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Section } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { DateBranchFilters, LinesNote, ReportPage, useScope, useScopeText } from './ReportPage'
import styles from './Reports.module.css'

type CashRow = DataOf<'reports/branch-cash'>['rows'][number]
type Till = DataOf<'tills'>['items'][number]

function Cash({ rows, currency, date }: { rows: readonly CashRow[]; currency: string; date: string }) {
  const t = useT(reports)
  const name = useNames()
  const { can } = useSession()
  const money = (value: Decimal) => formatMoney(value, currency)
  const figure = (gl: string, { branch }: CashRow, value: Decimal) =>
    can('gl:read') && !isZero(value) ? <a href={href(ledgerPath(gl, { currency, branch, from: yearStart(date), to: date }))}>{money(value)}</a> : money(value)
  const columns: readonly Column<CashRow>[] = [
    { id: 'branch', header: t('branch.column'), slot: 'primary', width: '26%', cell: ({ branch }) => name('branch', branch) },
    { id: 'vault', header: t('cash.vault'), align: 'end', width: '20%', cell: (row) => figure('1010', row, row.vault) },
    { id: 'tellers', header: t('cash.tellers'), align: 'end', width: '20%', cell: (row) => figure('1020', row, row.tellers) },
    { id: 'total', header: t('cash.total'), align: 'end', width: '20%', slot: 'amount', cell: ({ total }) => <strong>{money(total)}</strong> },
    { id: 'tills', header: t('cash.openTills'), align: 'end', slot: 'meta', cell: ({ openTills }) => openTills },
  ]
  return (
    <Section title={t('cash.section', { currency })} flush>
      <div className={styles.totalled}>
        <LedgerTable
          caption={t('cash.table', { currency })}
          columns={columns}
          rows={rows}
          rowKey={({ branch }) => branch}
          rowName={({ branch }) => name('branch', branch)}
          tabular
          footer={
            <tr>
              <th scope="row">{t('total')}</th>
              <td>{money(add(...rows.map(({ vault }) => vault)))}</td>
              <td>{money(add(...rows.map(({ tellers }) => tellers)))}</td>
              <td>{money(add(...rows.map(({ total }) => total)))}</td>
              <td>{rows.reduce((sum, { openTills }) => sum + openTills, 0)}</td>
            </tr>
          }
        />
      </div>
    </Section>
  )
}

function Tills({ rows }: { rows: readonly Till[] }) {
  const t = useT(reports)
  const name = useNames()
  const columns: readonly Column<Till>[] = [
    { id: 'teller', header: t('cash.teller'), slot: 'primary', cell: ({ userName }) => userName },
    { id: 'till', header: t('cash.till'), slot: 'metaEnd', cell: ({ tillId }) => <span className="mono">{tillId}</span> },
    { id: 'branch', header: t('branch.column'), slot: 'meta', cell: ({ branch }) => name('branch', branch) },
    { id: 'expected', header: t('cash.expected'), align: 'end', slot: 'amount', cell: ({ expectedAmount, currency }) => formatMoney(expectedAmount, currency) },
  ]
  return (
    <Section title={t('cash.tills')} note={t('cash.tills.note')} flush>
      <LedgerTable caption={t('cash.tills')} columns={columns} rows={rows} rowKey={({ tillId }) => tillId} rowName={({ userName }) => userName} />
    </Section>
  )
}

export default function CashPage() {
  const t = useT(reports)
  const language = useLanguage()
  const scopeText = useScopeText()
  const { can } = useSession()
  const { filters, branch, date } = useScope()
  const query = useRead('reports/branch-cash', { businessDate: filters.date, branch }, { keepPrevious: true })
  const tills = useRead('tills', { businessDate: date }, { when: can('till:read') && date !== '' })
  const data = query.data
  const open = (tills.data?.items ?? []).filter((till) => till.status === 'OPEN' && (!branch || till.branch === branch))
  const base = data?.totals.find(({ currency }) => currency === 'IDR')?.amount

  usePageMessage(data && base !== undefined ? { text: t('cash.message', { amount: formatMoneyWithSymbol(base, 'IDR'), date: formatDate(data.businessDate, language) }) } : undefined)

  const rows = (): CsvRow[] => [
    [t('branch.column'), t('currency'), t('cash.vault'), t('cash.tellers'), t('cash.total'), t('cash.openTills')],
    ...(data?.rows ?? []).map((row) => [row.branch, row.currency, row.vault, row.tellers, row.total, row.openTills]),
  ]
  return (
    <ReportPage id="cash" scope={date && scopeText({ to: date, branch })} busy={query.fetching} file={data && { name: [t('cash.file'), data.businessDate, branch], rows }} filters={<DateBranchFilters id="cash" />}>
      <Ready query={query} permission="report:branch">
        {(report) =>
          report.rows.length === 0 ? (
            <EmptyState title={t('cash.none')}>{t('cash.noneBody')}</EmptyState>
          ) : (
            <>
              {[...new Set(report.rows.map(({ currency }) => currency))].sort(byCurrency).map((currency) => (
                <Cash key={currency} currency={currency} date={report.businessDate} rows={report.rows.filter((row) => row.currency === currency)} />
              ))}
              {open.length > 0 && <Tills rows={open} />}
              <LinesNote />
            </>
          )
        }
      </Ready>
    </ReportPage>
  )
}
