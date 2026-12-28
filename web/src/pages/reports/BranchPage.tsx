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
import { add, formatMoney, formatMoneyWithSymbol, shareOf, type Decimal } from '@/lib/money'
import { href, navigate } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { TotalRow, useKeyColumns } from '@/ui/keyColumns'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Section } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { DateBranchFilters, LinesNote, ReportPage, useScope, useScopeText } from './ReportPage'
import styles from './Reports.module.css'

type Portfolio = DataOf<'reports/loan-portfolio'>
type Maturity = DataOf<'reports/deposit-maturity'>
type Deposit = DataOf<'overview'>['depositsByCurrency'][number]

const idr = (value: Decimal) => formatMoney(value, 'IDR')

function Deposits({ rows, branch }: { rows: readonly Deposit[]; branch: string | undefined }) {
  const t = useT(reports)
  const narrow = useMedia(NARROW)
  const columns: readonly Column<Deposit>[] = [
    { id: 'currency', header: t('currency'), slot: 'primary', cell: ({ currency }) => currency },
    { id: 'accounts', header: t('deposits.accounts'), align: 'end', slot: 'meta', cell: ({ accountCount }) => (narrow ? t('deposits.accounts.count', { count: accountCount }) : accountCount) },
    { id: 'opening', header: t('deposits.opening'), align: 'end', cell: ({ opening, currency }) => formatMoney(opening, currency) },
    { id: 'credits', header: t('deposits.credits'), align: 'end', cell: ({ creditTotal, currency }) => formatMoney(creditTotal, currency) },
    { id: 'debits', header: t('deposits.debits'), align: 'end', cell: ({ debitTotal, currency }) => formatMoney(debitTotal, currency) },
    { id: 'closing', header: t('deposits.closing'), align: 'end', slot: 'amount', cell: ({ ledgerBalance, currency }) => <strong>{formatMoney(ledgerBalance, currency)}</strong> },
  ]
  return (
    <Section title={t('deposits')} note={t('deposits.note')} actions={<LinkButton to={`/reports/day${branch ? `?branch=${branch}` : ''}`}>{t('deposits.day')}</LinkButton>} flush>
      <LedgerTable caption={t('deposits.table')} columns={columns} rows={rows.toSorted((left, right) => byCurrency(left.currency, right.currency))} rowKey={({ currency }) => currency} rowName={({ currency }) => currency} />
    </Section>
  )
}

function Loans({ report, branch }: { report: Portfolio; branch: string | undefined }) {
  const t = useT(reports)
  const name = useNames()
  const { can } = useSession()
  const narrow = useMedia(NARROW)
  const { buckets, branches, totalCount, totalOutstanding, businessDate } = report
  const ledger = can('gl:read') ? ledgerPath('1200', { branch, from: yearStart(businessDate), to: businessDate }) : undefined
  const columns = useKeyColumns<Portfolio['buckets'][number]>(
    [
      { id: 'bucket', header: t('column.bucket'), width: '28%', cell: ({ bucket }) => <span className="nowrap">{t(`loans.bucket.${bucket}`)}</span> },
      { id: 'count', header: t('loans.count'), align: 'end', width: '14%', cell: ({ count }) => count },
      { id: 'outstanding', header: t('loans.outstanding'), align: 'end', width: '22%', cell: ({ outstanding }) => idr(outstanding) },
      { id: 'share', header: t('loans.share'), align: 'end', width: '14%', cell: ({ outstanding }) => shareOf(outstanding, totalOutstanding) },
      { id: 'due', header: t('loans.due'), align: 'end', width: '22%', cell: ({ dueAmount }) => idr(dueAmount) },
    ],
    ['outstanding'],
  )
  const lines = ledger && <LinkButton to={ledger}>GL 1200</LinkButton>
  const links = can('loan:read') ? (
    <ButtonRow>
      <LinkButton to="/loans">{t('loans.open')}</LinkButton>
      {lines}
    </ButtonRow>
  ) : (
    lines
  )
  return (
    <>
      <Section title={t('loans')} note={totalCount > 0 && t('loans.note', { count: totalCount })} actions={links} flush={totalCount > 0}>
        {totalCount === 0 ? (
          <p>{t('loans.none')}</p>
        ) : (
          <div className={styles.totalled}>
            <LedgerTable
              caption={t('loans.table')}
              columns={columns}
              rows={buckets}
              rowKey={({ bucket }) => bucket}
              rowName={({ bucket }) => t(`loans.bucket.${bucket}`)}
              tabular
              footer={<TotalRow label={t('total')} columns={columns} totals={{ count: totalCount, outstanding: idr(totalOutstanding), due: idr(add(...buckets.map(({ dueAmount }) => dueAmount))) }} />}
            />
          </div>
        )}
      </Section>
      {!branch && branches.length > 0 && (
        <Section title={t('loans.where')} flush>
          <LedgerTable
            caption={t('loans.where.table')}
            columns={[
              { id: 'branch', header: t('branch.column'), slot: 'primary', cell: (row) => (narrow ? name('branch', row.branch) : <a href={href(`/reports/branch?branch=${row.branch}`)}>{name('branch', row.branch)}</a>) },
              { id: 'count', header: t('loans.count'), align: 'end', slot: 'meta', cell: ({ count }) => (narrow ? t('loans.count.of', { count }) : count) },
              { id: 'outstanding', header: t('loans.outstanding'), align: 'end', slot: 'amount', cell: ({ outstanding }) => idr(outstanding) },
            ]}
            rows={branches}
            rowKey={(row) => row.branch}
            rowName={(row) => name('branch', row.branch)}
            onOpen={(row) => navigate(`/reports/branch?branch=${row.branch}`)}
          />
        </Section>
      )}
    </>
  )
}

function Maturities({ report, branch }: { report: Maturity; branch: string | undefined }) {
  const t = useT(reports)
  const { can } = useSession()
  const { buckets, totalCount, totalPrincipal, businessDate } = report
  const columns = useKeyColumns<Maturity['buckets'][number]>(
    [
      { id: 'bucket', header: t('column.bucket'), width: '28%', cell: ({ bucket }) => <span className="nowrap">{t(`maturity.bucket.${bucket}`)}</span> },
      { id: 'count', header: t('maturity.count'), align: 'end', width: '14%', cell: ({ count }) => count },
      { id: 'principal', header: t('maturity.principal'), align: 'end', width: '22%', cell: ({ principal }) => idr(principal) },
      { id: 'share', header: t('loans.share'), align: 'end', width: '14%', cell: ({ principal }) => shareOf(principal, totalPrincipal) },
      { id: 'accrued', header: t('maturity.accrued'), align: 'end', width: '22%', cell: ({ accruedPosted }) => idr(accruedPosted) },
    ],
    ['principal'],
  )
  return (
    <Section
      title={t('maturity')}
      note={totalCount > 0 && t('maturity.note', { count: totalCount })}
      actions={can('gl:read') && <LinkButton to={ledgerPath('2030', { branch, from: yearStart(businessDate), to: businessDate })}>GL 2030</LinkButton>}
      flush={totalCount > 0}
    >
      {totalCount === 0 ? (
        <p>{t('maturity.none')}</p>
      ) : (
        <div className={styles.totalled}>
          <LedgerTable
            caption={t('maturity.table')}
            columns={columns}
            rows={buckets}
            rowKey={({ bucket }) => bucket}
            rowName={({ bucket }) => t(`maturity.bucket.${bucket}`)}
            tabular
            footer={<TotalRow label={t('total')} columns={columns} totals={{ count: totalCount, principal: idr(totalPrincipal), accrued: idr(add(...buckets.map(({ accruedPosted }) => accruedPosted))) }} />}
          />
        </div>
      )}
    </Section>
  )
}

export default function BranchPage() {
  const t = useT(reports)
  const name = useNames()
  const language = useLanguage()
  const scopeText = useScopeText()
  const { can } = useSession()
  const { today, branch } = useScope()
  const loans = useRead('reports/loan-portfolio', { branch }, { keepPrevious: true })
  const maturity = useRead('reports/deposit-maturity', { branch }, { keepPrevious: true })
  const overview = useRead('overview', { branch }, { when: can('journal:read'), keepPrevious: true })
  const [portfolio, deposits] = [loans.data, maturity.data]

  usePageMessage(
    portfolio && deposits && { text: t('branch.message', { loans: formatMoneyWithSymbol(portfolio.totalOutstanding, 'IDR'), deposits: formatMoneyWithSymbol(deposits.totalPrincipal, 'IDR'), date: formatDate(portfolio.businessDate, language) }) },
  )

  const where = branch ? name('branch', branch) : ''
  const rows = (): CsvRow[] => [
    [t('group'), t('branch.column'), t('column.bucket'), t('column.count'), t('currency'), t('deposits.opening'), t('deposits.credits'), t('deposits.debits'), t('column.balance'), t('loans.due'), t('maturity.accrued')],
    ...(overview.data?.depositsByCurrency ?? []).map((row) => [t('deposits'), where, '', row.accountCount, row.currency, row.opening, row.creditTotal, row.debitTotal, row.ledgerBalance, '', '']),
    ...(portfolio?.buckets ?? []).map((row) => [t('loans'), where, t(`loans.bucket.${row.bucket}`), row.count, 'IDR', '', '', '', row.outstanding, row.dueAmount, '']),
    ...(branch ? [] : (portfolio?.branches ?? [])).map((row) => [t('loans.where'), name('branch', row.branch), '', row.count, 'IDR', '', '', '', row.outstanding, '', '']),
    ...(deposits?.buckets ?? []).map((row) => [t('maturity'), where, t(`maturity.bucket.${row.bucket}`), row.count, 'IDR', '', '', '', row.principal, '', row.accruedPosted]),
  ]
  return (
    <ReportPage
      id="branch"
      scope={today && scopeText({ to: today, branch })}
      busy={loans.fetching || maturity.fetching}
      file={portfolio && deposits && { name: [t('branch.file'), portfolio.businessDate, branch], rows }}
      filters={<DateBranchFilters id="branch" dated={false} />}
    >
      <Ready query={loans} permission="report:branch">
        {(report) => (
          <>
            {overview.data && <Deposits rows={overview.data.depositsByCurrency} branch={branch} />}
            <Loans report={report} branch={branch} />
            <Ready query={maturity} permission="report:branch">
              {(terms) => <Maturities report={terms} branch={branch} />}
            </Ready>
            <LinesNote />
          </>
        )}
      </Ready>
    </ReportPage>
  )
}
