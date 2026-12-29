import { byCurrency, ledgerPath, readBranchBooks, yearStart, type TrialBalance } from '@/data/books'
import { useCollected } from '@/data/collect'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { ledger } from '@/i18n/ledger.id'
import { useNames } from '@/i18n/useNames'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { formatMoney, isZero, subtract, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { COMPACT, NARROW, PAPER, useMedia } from '@/lib/useMedia'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { ExportActions } from '@/ui/ExportActions'
import { FilterBar } from '@/ui/FilterBar'
import { TotalRow } from '@/ui/keyColumns'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { BranchFilter, DateFilter } from '@/ui/ScopeFilter'
import { OwnRequests } from '@/ui/posting/OwnRequests'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { useScopeFilters } from '@/ui/useScopeFilters'
import { GlCell } from './GlCell'
import { proofRows, type ProofRow } from './rules'
import { Sided } from './Sided'
import styles from './Ledger.module.css'

const REQUESTS = ['GL_JOURNAL'] as const

type Row = TrialBalance['rows'][number]
type Total = TrialBalance['totals'][number]

function Proof({ book, branches, date }: { book: TrialBalance; branches: readonly TrialBalance[]; date: string }) {
  const t = useT(ledger)
  const name = useNames()
  const language = useLanguage()
  const nameOf = ({ total, branch }: ProofRow) => (branch ? `${total.currency}, ${name('branch', branch)}` : total.currency)
  const wordOf = ({ total, balanced, checked }: ProofRow) => {
    if (!isZero(total.difference)) return t('proof.off')
    return checked ? t('proof.ok.branches', { balanced, count: checked }) : t('proof.ok')
  }
  const columns: readonly Column<ProofRow>[] = [
    { id: 'currency', header: t('proof.currency'), slot: 'primary', cell: nameOf },
    { id: 'debit', header: t('proof.debit'), align: 'end', slot: 'amount', cell: ({ total }) => formatMoney(total.closingDebit, total.currency), brief: ({ total }) => <Sided value={total.closingDebit} currency={total.currency} /> },
    { id: 'credit', header: t('proof.credit'), align: 'end', slot: 'metaEnd', cell: ({ total }) => formatMoney(total.closingCredit, total.currency), brief: ({ total }) => <Sided value={subtract('0.00', total.closingCredit)} currency={total.currency} /> },
    { id: 'difference', header: t('proof.difference'), align: 'end', cell: ({ total }) => <strong>{formatMoney(total.difference, total.currency)}</strong> },
    { id: 'state', header: t('proof.state'), slot: 'status', cell: (row) => <StatusWord code={isZero(row.total.difference) && row.balanced === row.checked ? 'PASS' : 'FAIL'} word={wordOf(row)} /> },
  ]
  return (
    <Section title={t('proof')} note={t('proof.note', { date: formatDate(date, language) })} flush>
      <LedgerTable caption={t('proof.table')} columns={columns} rows={proofRows(book, branches)} rowKey={nameOf} rowName={nameOf} />
    </Section>
  )
}

function Trial({ rows, total, branch, date }: { rows: readonly Row[]; total: Total; branch: string | undefined; date: string }) {
  const t = useT(ledger)
  const narrow = useMedia(NARROW)
  const compact = useMedia(COMPACT)
  const paper = useMedia(PAPER)
  const { currency } = total
  const money = (value: Decimal) => (isZero(value) ? '' : formatMoney(value, currency))
  const scope = { currency, branch, from: yearStart(date), to: date }
  const balances: readonly Column<Row>[] = narrow || (compact && !paper)
    ? [{ id: 'closing', header: t('col.closing'), align: 'end', cell: (row) => <Sided value={subtract(row.closingDebit, row.closingCredit)} currency={currency} /> }]
    : [
        { id: 'closingDebit', header: t('col.closingDebit'), align: 'end', width: '14%', cell: ({ closingDebit }) => money(closingDebit) },
        { id: 'closingCredit', header: t('col.closingCredit'), align: 'end', width: '14%', cell: ({ closingCredit }) => money(closingCredit) },
      ]
  const movements: readonly Column<Row>[] = [
    { id: 'opening', header: t('col.opening'), align: 'end', width: '14%', cell: ({ opening }) => <Sided value={opening} currency={currency} /> },
    { id: 'debit', header: t('col.debit'), align: 'end', width: '14%', cell: ({ debitTotal }) => money(debitTotal) },
    { id: 'credit', header: t('col.credit'), align: 'end', width: '14%', cell: ({ creditTotal }) => money(creditTotal) },
  ]
  // Where two closing columns find no room beside the padding of a screen, one shows the balance with its side, and the two totals stand above each other. A phone has it first.
  const columns: readonly Column<Row>[] = [{ id: 'gl', header: t('col.gl'), width: '30%', cell: ({ gl }) => <GlCell gl={gl} scope={scope} /> }, ...(narrow ? [...balances, ...movements] : [...movements, ...balances])]
  const [closingDebit, closingCredit] = [formatMoney(total.closingDebit, currency), formatMoney(total.closingCredit, currency)]
  const totals = {
    debit: formatMoney(total.debitTotal, currency),
    credit: formatMoney(total.creditTotal, currency),
    closingDebit,
    closingCredit,
    closing: <>{closingDebit} {t('side.D')}<br />{closingCredit} {t('side.C')}</>,
  }
  return (
    <Section title={t('trial', { currency })} note={t('trial.count', { count: rows.length })} flush>
      <div className={styles.trial}>
        <LedgerTable
          caption={t('trial.table', { currency })}
          columns={columns}
          rows={rows}
          rowKey={({ gl }) => gl}
          rowName={({ gl }) => gl}
          onOpen={({ gl }) => navigate(ledgerPath(gl, scope))}
          tabular
          footer={<TotalRow label={t('trial.total')} columns={columns} totals={totals} />}
        />
      </div>
    </Section>
  )
}

export default function LedgerPage() {
  const t = useT(ledger)
  const word = useT(common)
  const name = useNames()
  const { can } = useSession()
  const { filters, setFilters, today } = useScopeFilters()
  const { branch, date: businessDate } = filters
  const query = useRead('gl/trial-balance', { businessDate, branch }, { keepPrevious: true })
  const perBranch = useCollected('branch books', { businessDate }, readBranchBooks, !branch)
  const data = query.data
  const branches = (!branch && perBranch.data) || []
  const balanced = data?.balanced && branches.every((book) => book.balanced)

  usePageMessage(data && data.rows.length > 0 ? (balanced ? { text: branch ? t('message.balanced.branch', { branch: name('branch', branch) }) : t('message.balanced'), tone: 'ok' } : { text: t('message.unbalanced'), tone: 'fail' }) : undefined)
  usePrimaryAction(can('gl:post') ? { label: t('entry.new'), run: () => navigate('/ledger/entry') } : undefined)

  const rowsOf = (book: TrialBalance, currency: string) => book.rows.filter((row) => row.currency === currency)
  const file = (book: TrialBalance): CsvRow[] => [
    [t('proof.currency'), t('col.gl'), t('line.what'), t('col.opening'), t('col.debit'), t('col.credit'), t('col.closingDebit'), t('col.closingCredit')],
    ...book.rows.map((row) => [row.currency, row.gl, name('gl', row.gl), row.opening, row.debitTotal, row.creditTotal, row.closingDebit, row.closingCredit]),
  ]
  return (
    <Page
      title={t('title')}
      code="NXGLB01"
      sub={t('sub')}
      tools={
        data && (
          <ButtonRow>
            <LinkButton to="/ledger/snapshots">{t('snapshots.open')}</LinkButton>
            <ExportActions name={[t('trial.file'), data.businessDate, branch].filter(Boolean).join('-')} rows={() => file(data)} />
          </ButtonRow>
        )
      }
    >
      <OwnRequests operations={REQUESTS} />
      <Sheet busy={query.fetching}>
        <FilterBar active={[businessDate, branch].filter(Boolean).length} onClear={() => setFilters({ date: undefined, branch: undefined })}>
          <DateFilter id="ledger-date" label={word('scope.date')} value={businessDate ?? today} max={today} onChange={(date) => setFilters({ date: date === today ? undefined : date })} />
          <BranchFilter id="ledger-branch" value={branch} onChange={(next) => setFilters({ branch: next })} />
        </FilterBar>
        <Ready query={query} permission="gl:read">
          {(book) =>
            book.rows.length === 0 ? (
              <EmptyState title={t('trial.empty')}>{t('trial.emptyBody')}</EmptyState>
            ) : (
              <>
                <Proof book={book} branches={branches} date={book.businessDate} />
                {book.totals.toSorted((left, right) => byCurrency(left.currency, right.currency)).map((total) => (
                  <Trial key={total.currency} rows={rowsOf(book, total.currency)} total={total} branch={branch} date={book.businessDate} />
                ))}
                <p className={styles.help}>{t('side.note')}. {!can('gl:post') && t('entry.who')}</p>
              </>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}

