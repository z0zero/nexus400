import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { formatDecimal, formatMoneyWithSymbol } from '@/lib/money'
import { navigate, useQueryState } from '@/lib/router'
import { AccessNote, useAccess } from '@/ui/Access'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { BranchFilter } from '@/ui/ScopeFilter'
import { OwnRequests } from '@/ui/posting/OwnRequests'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Ladder } from './Ladder'
import { BUCKETS, bucketOf, INSTRUCTIONS, ladderOf, type Bucket, type Deposit } from './rules'
import { useWhen } from './useWhen'
import styles from './Deposits.module.css'

const REQUESTS = ['TD_OPEN', 'TD_BREAK'] as const

const SIZE = 18
/** Largest page of the contract. The list has no filter of its own, so it is read whole and filtered here. */
const WINDOW = 200
const isBucket = (value: string | undefined): value is Bucket => BUCKETS.some(({ bucket }) => bucket === value)

function Found({ found, total, businessDate }: { found: readonly Deposit[]; total: number; businessDate: string }) {
  const t = useT(deposits)
  const name = useNames()
  const language = useLanguage()
  const when = useWhen(businessDate)
  const [filters, setFilters] = useQueryState()
  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  // The ladder follows these two filters, so a rung always counts the rows it opens below.
  const scoped = found.filter((row) => (!filters.branch || row.branch === filters.branch) && (!filters.instruction || row.instruction === filters.instruction))
  const rungs = ladderOf(scoped, businessDate)
  const due = isBucket(filters.due) ? filters.due : undefined
  const status = filters.status ?? 'ACTIVE'
  const rows = scoped
    .filter((row) => (status === 'ANY' || row.status === status) && (!due || (row.status === 'ACTIVE' && bucketOf(row.maturityDate, businessDate) === due)))
    .sort((left, right) => left.maturityDate.localeCompare(right.maturityDate) || left.accountNo.localeCompare(right.accountNo))
  const page = Math.min(Number(filters.page) || 0, Math.max(Math.ceil(rows.length / SIZE) - 1, 0))
  const soon = rungs[0]!
  usePageMessage({ text: soon.count > 0 ? t('message.due', { count: soon.count, amount: formatMoneyWithSymbol(soon.principal, 'IDR') }) : t('message.none') })

  const instruction: Column<Deposit> = { id: 'instruction', header: t('col.instruction'), slot: 'status', cell: (row) => (row.status === 'ACTIVE' ? t(`instruction.${row.instruction}`) : '') }
  const state: Column<Deposit> = { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <StatusWord code={row.status === 'ACTIVE' ? 'ACTIVE' : 'CLOSED'} word={row.status === 'ACTIVE' ? undefined : t(`status.${row.status}`)} /> }
  const columns: readonly Column<Deposit>[] = [
    {
      id: 'maturity',
      header: t('col.maturity'),
      slot: 'meta',
      cell: (row) => (
        <span className={styles.date}>
          <span className="nowrap">{formatDate(row.maturityDate, language)}</span>
          {row.status === 'ACTIVE' && <span className="help">{when(row.maturityDate)}</span>}
        </span>
      ),
    },
    { id: 'number', header: t('col.number'), slot: 'metaEnd', cell: (row) => <Identifier value={row.accountNo} to={`/deposits/${row.accountNo}`} /> },
    { id: 'customer', header: t('col.customer'), slot: 'primary', cell: (row) => <strong>{row.customerName}</strong> },
    { id: 'branch', header: t('col.branch'), cell: (row) => name('branch', row.branch) },
    {
      id: 'terms',
      header: t('col.product'),
      cell: (row) => (
        <span className={styles.date}>
          <span className="nowrap">{t('months', { months: row.termMonths })}</span>
          <span className="nowrap">{`${formatDecimal(row.rate, 2)}%`}</span>
        </span>
      ),
    },
    { id: 'principal', header: t('col.principal'), align: 'end', slot: 'amount', cell: (row) => <strong><Money value={row.principal} currency="IDR" /></strong> },
    // Among active deposits the status would only repeat itself. Among all of them it is what tells the rows apart.
    status === 'ACTIVE' ? instruction : state,
  ]
  return (
    <>
      <Section title={t('ladder')} note={t('ladder.note', { count: rungs.reduce((sum, { count }) => sum + count, 0) })} flush>
        <Ladder rungs={rungs} total={t(filters.branch || filters.instruction ? 'ladder.total.found' : 'ladder.total')} chosen={due} onChoose={(bucket) => change({ due: bucket, status: undefined })} />
      </Section>
      <FilterBar active={[filters.status, due, filters.branch, filters.instruction].filter(Boolean).length} onClear={() => change({ status: undefined, due: undefined, branch: undefined, instruction: undefined })}>
        <SelectFilter id="deposit-status" label={t('filter.status')} all={t('filter.status.active')} value={filters.status} options={[...(['MATURED', 'BROKEN'] as const).map((value) => ({ value, label: t(`status.${value}`) })), { value: 'ANY', label: t('filter.status.any') }]} onChange={(next) => change({ status: next, ...(next && next !== 'ANY' ? { due: undefined } : {}) })} />
        <SelectFilter id="deposit-due" label={t('filter.due')} all={t('filter.due.all')} value={due} options={BUCKETS.map(({ bucket }) => ({ value: bucket, label: t(`bucket.${bucket}`) }))} onChange={(next) => change({ due: next, ...(next ? { status: undefined } : {}) })} />
        <SelectFilter id="deposit-instruction" label={t('filter.instruction')} all={t('filter.instruction.all')} value={filters.instruction} options={INSTRUCTIONS.map((value) => ({ value, label: t(`instruction.${value}`) }))} onChange={(instruction) => change({ instruction })} />
        <BranchFilter id="deposit-branch" customers value={filters.branch} onChange={(branch) => change({ branch })} />
      </FilterBar>
      {rows.length > 0 ? (
        <Section title={t('list')} note={t('list.count', { count: rows.length })} flush>
          <LedgerTable caption={t('list')} columns={columns} rows={rows.slice(page * SIZE, (page + 1) * SIZE)} rowKey={(row) => row.accountNo} rowName={(row) => formatAccountNo(row.accountNo)} onOpen={(row) => navigate(`/deposits/${row.accountNo}`)} />
          {total > WINDOW && <p className={styles.cut}>{t('list.cut', { window: WINDOW, total })}</p>}
          <Pagination page={page} size={SIZE} total={rows.length} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
        </Section>
      ) : (
        <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
      )}
    </>
  )
}

export default function DepositsPage() {
  const t = useT(deposits)
  const access = useAccess('deposit:write')
  const query = useRead('term-deposits', { size: WINDOW })
  const day = useRead('system/business-day', {})
  const place = () => navigate('/deposits/new')
  usePrimaryAction(access.allowed ? { label: t('place'), run: place } : undefined)
  useKeys(access.allowed ? [{ key: 'F6', label: t('place'), run: place }] : [])
  return (
    <Page title={t('title')} code="NXTDP01" sub={t('sub')}>
      <OwnRequests operations={REQUESTS} />
      <Sheet busy={query.fetching}>
        <Ready query={query} permission="account:read">
          {({ items, total }) => <Ready query={day}>{({ businessDate }) => <Found found={items} total={total} businessDate={businessDate} />}</Ready>}
        </Ready>
        {!access.allowed && (
          <Section title={t('place')}>
            <AccessNote access={access} />
          </Section>
        )}
      </Sheet>
    </Page>
  )
}
