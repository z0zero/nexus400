import type { PageProps } from '@/app/area'
import { glAccount, yearStart } from '@/data/books'
import { readAll } from '@/data/collect'
import { useBank } from '@/data/context'
import type { Schemas } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { ledger } from '@/i18n/ledger.id'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import type { CsvRow } from '@/lib/csv'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatAccountNo, formatDate, formatTime } from '@/lib/format'
import { formatMoney, subtract } from '@/lib/money'
import { navigate } from '@/lib/router'
import { DRAWER, NARROW, useMedia } from '@/lib/useMedia'
import { AccountName } from '@/ui/AccountName'
import { LinkButton } from '@/ui/Button'
import { ExportActions } from '@/ui/ExportActions'
import { FilterBar } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { Position } from '@/ui/Position'
import { BranchFilter, CurrencyFilter, DateFilter } from '@/ui/ScopeFilter'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { useScopeFilters } from '@/ui/useScopeFilters'
import { wholeNumbers } from '@/ui/wholeNumbers'
import { closedReason } from './rules'
import { useSided } from './Sided'
import styles from './Ledger.module.css'

type Line = Schemas['GlLedgerLine']
const SIZE = 25

function Lines({ rows, currency, showBranch }: { rows: readonly Line[]; currency: string; showBranch: boolean }) {
  const t = useT(ledger)
  const name = useNames()
  const language = useLanguage()
  const sided = useSided()
  const narrow = useMedia(NARROW)
  const drawer = useMedia(DRAWER)
  const remark = useRemark()
  const type = (line: Line) => name('txn', line.txnCode)
  const about = (line: Line) => (line.accountNo ? <><AccountName accountNo={line.accountNo} fallback="" /> <span className="nowrap">{formatAccountNo(line.accountNo)}</span></> : remark(line))
  const branchOf = ({ branch }: Line) => <span className="nowrap">{name('branch', branch)}</span>
  const reference: Column<Line> = { id: 'reference', header: t('line.reference'), slot: 'meta', cell: (line) => <Identifier value={line.reference} to={`/journal/${line.reference}`} /> }
  // A row leads to its journal, so on a phone the row itself has to say whose line it is and what it left behind.
  const receipt: readonly Column<Line>[] = [
    { id: 'what', header: t('line.what'), slot: 'primary', cell: type },
    { id: 'amount', header: t('line.amount'), slot: 'amount', cell: ({ drCr, amount }) => sided(drCr === 'D' ? amount : subtract('0.00', amount), currency) },
    { id: 'date', header: t('line.date'), slot: 'meta', cell: ({ businessDate }) => <span className="nowrap">{formatDate(businessDate, language)}</span> },
    reference,
    { id: 'balance', header: t('line.balance'), slot: 'metaEnd', cell: ({ balance }) => <span className="nowrap">{t('line.balanceIs', { amount: sided(balance, currency) })}</span> },
    { id: 'about', header: t('line.account'), slot: 'status', cell: (line) => <span className="help">{about(line)}{showBranch && <> {branchOf(line)}</>}</span> },
  ]
  const table: readonly Column<Line>[] = [
    { id: 'date', header: t('line.date'), cell: (line) => <span className="nowrap">{formatDate(line.businessDate, language)}, {formatTime(line.postedAt)}</span> },
    reference,
    {
      id: 'what',
      header: t('line.what'),
      cell: (line) => (
        <span className={styles.what}>
          <span>{type(line)}</span>
          {about(line) && <span className="help">{about(line)}</span>}
          {showBranch && drawer && <span className="help">{branchOf(line)}</span>}
        </span>
      ),
    },
    ...(showBranch && !drawer ? [{ id: 'branch', header: t('line.branch'), cell: branchOf }] : []),
    { id: 'debit', header: t('line.debit'), align: 'end', cell: ({ drCr, amount }) => drCr === 'D' && formatMoney(amount, currency) },
    { id: 'credit', header: t('line.credit'), align: 'end', cell: ({ drCr, amount }) => drCr === 'C' && formatMoney(amount, currency) },
    { id: 'balance', header: t('line.balance'), align: 'end', cell: ({ balance }) => sided(balance, currency) },
  ]
  const columns = narrow ? receipt : table
  return <LedgerTable caption={t('lines')} columns={columns} rows={rows} rowKey={({ reference, lineNo }) => `${reference}-${lineNo}`} rowName={({ reference }) => reference} onOpen={({ reference }) => navigate(`/journal/${reference}`)} />
}

export default function AccountPage({ params: { gl = '' } }: PageProps) {
  const t = useT(ledger)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const { client } = useBank()
  const remark = useRemark()
  const { can } = useSession()
  const { filters, setFilters, today } = useScopeFilters()
  const to = filters.to ?? today
  const from = filters.from ?? yearStart(to)
  const currency = filters.currency ?? 'IDR'
  const page = Number(filters.page) || 0
  const scope = { currency: currency as Schemas['CurrencyCode'], branch: filters.branch, from, to }
  const query = useRead('gl/ledger/{gl}', { gl, ...scope, page, size: SIZE }, { when: to !== '', keepPrevious: true })
  const account = glAccount(gl)
  const closed = closedReason(gl)
  const range = { from: formatDate(from, language), to: formatDate(to, language) }

  usePageMessage(query.data && { text: from === to ? t('account.message.day', { count: query.data.total, date: range.to }) : t('account.message', { count: query.data.total, ...range }) })
  usePrimaryAction(can('gl:post') && account?.manual ? { label: t('entry.new'), run: () => navigate('/ledger/entry') } : undefined)

  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  const file = async (): Promise<CsvRow[]> => [
    [t('line.date'), t('line.reference'), t('line.what'), t('line.branch'), t('line.account'), t('line.debit'), t('line.credit'), t('line.balance')],
    ...(await readAll(client, 'gl/ledger/{gl}', { gl, ...scope })).map((line) => [line.businessDate, line.reference, [name('txn', line.txnCode), remark(line)].filter(Boolean).join(', '), line.branch, line.accountNo, line.drCr === 'D' ? line.amount : '', line.drCr === 'C' ? line.amount : '', line.balance]),
  ]
  const opposite = (value: string) => subtract('0.00', value)
  const normal = account?.normal ?? 'D'
  return (
    <Page
      title={account ? `${gl} ${name('gl', gl)}` : gl}
      code="NXGLB04"
      sub={account && t(`account.sub.${normal}`, { class: t(`class.${account.class}`) })}
      tools={query.data && <ExportActions name={['gl', gl, currency, filters.branch, from, to].filter(Boolean).join('-')} rows={file} />}
    >
      <Sheet busy={query.fetching}>
        {account && (
          <FilterBar active={['currency', 'branch', 'from', 'to'].filter((filter) => filters[filter]).length} onClear={() => change({ currency: undefined, branch: undefined, from: undefined, to: undefined })}>
            <CurrencyFilter id="account-currency" value={currency} onChange={(next) => change({ currency: next })} />
            <BranchFilter id="account-branch" value={filters.branch} onChange={(next) => change({ branch: next })} />
            <DateFilter id="account-from" label={word('scope.from')} value={from} max={to} onChange={(next) => change({ from: next })} />
            <DateFilter id="account-to" label={word('scope.to')} value={to} min={from} max={today} onChange={(next) => change({ to: next })} />
          </FilterBar>
        )}
        <Ready
          query={query}
          permission="gl:read"
          missing={
            <EmptyState title={t('account.missing', { gl })} action={<LinkButton to="/ledger">{t('account.back')}</LinkButton>}>
              {t('account.missingBody')}
            </EmptyState>
          }
        >
          {(book) => (
            <>
              <Section title={t('movement')} note={<>{wholeNumbers(from === to ? range.to : t('movement.note', range))}{filters.branch && <><br />{name('branch', filters.branch)}</>}</>}>
                <Position
                  currency={currency}
                  terms={
                    normal === 'D'
                      ? [
                          { label: t('movement.opening'), value: book.opening },
                          { label: t('movement.debits'), value: book.totals.debitAmount, sign: '+' },
                          { label: t('movement.credits'), value: book.totals.creditAmount, sign: '\u2212' },
                        ]
                      : [
                          { label: t('movement.opening'), value: opposite(book.opening) },
                          { label: t('movement.credits'), value: book.totals.creditAmount, sign: '+' },
                          { label: t('movement.debits'), value: book.totals.debitAmount, sign: '\u2212' },
                        ]
                  }
                  total={{ label: t('movement.closing'), value: normal === 'D' ? book.closing : opposite(book.closing) }}
                />
              </Section>
              <Section title={t('lines')} note={book.total > 0 && t('lines.count', { count: book.total })} flush>
                {book.total === 0 ? (
                  <EmptyState title={t('lines.empty')}>{t('lines.emptyBody')}</EmptyState>
                ) : (
                  <>
                    <Lines rows={book.items} currency={currency} showBranch={!filters.branch} />
                    <Pagination page={page} size={SIZE} total={book.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
                  </>
                )}
              </Section>
              <Section title={t('rule')}>
                <p className={styles.text}>
                  {closed ? t(closed) : t('rule.open')} {account?.centralised && t('rule.central')}
                </p>
              </Section>
            </>
          )}
        </Ready>
      </Sheet>
    </Page>
  )
}

