import { useState } from 'react'
import branches from '@contracts/catalog/branches.json'
import type { Account, ParamsOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { accounts } from '@/i18n/accounts.id'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatAccountNo } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { navigate, useQueryState } from '@/lib/router'
import { DRAWER, NARROW, useMedia } from '@/lib/useMedia'
import { TextInput } from '@/ui/Field'
import { Filter, FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { isTransactional } from '@/ui/posting/checks'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { searchText } from '@/ui/useAccountOptions'
import { AccountStatus } from './AccountStatus'
import { ACCOUNT_PRODUCTS, CURRENCIES, PRODUCT_CODES } from './rules'
import styles from './Accounts.module.css'

const SIZE = 18
/** Largest page the contract allows. The currency filter reads this many accounts, because the bank has no such filter. */
const WINDOW = 200
const STATUSES = ['ACTIVE', 'INACTIVE', 'DORMANT', 'CLOSED'] as const

/** One product may be the only one in a currency. Then the bank can do the filtering. */
function productFor(currency: string | undefined): string | undefined {
  const inCurrency = currency === undefined || currency === 'IDR' ? [] : ACCOUNT_PRODUCTS.filter(({ currencies }) => currencies.includes(currency))
  return inCurrency.length === 1 ? inCurrency[0]!.code : undefined
}

export default function AccountsPage() {
  const t = useT(accounts)
  const word = useT(common)
  const name = useNames()
  const { can } = useSession()
  const [filters, setFilters] = useQueryState()
  const [search, setSearch] = useState(filters.query ?? '')
  const page = Number(filters.page) || 0
  const { currency } = filters
  const query = useRead(
    'accounts',
    {
      query: filters.query && searchText(filters.query),
      branch: filters.branch,
      product: filters.product ?? productFor(currency),
      status: filters.status,
      ...(currency ? { page: 0, size: WINDOW } : { page, size: SIZE }),
    } as ParamsOf<'accounts'>,
    { keepPrevious: true },
  )
  const opens = can('account:write')
  const open = () => navigate('/accounts/open')
  usePageMessage({ text: t('list.message') })
  usePrimaryAction(opens ? { label: t('open'), run: open } : undefined)
  useKeys(opens ? [{ key: 'F6', label: t('open'), run: open }] : [])

  // A phone shows one amount per account. Nothing is available from a deposit or loan, so there it is the balance.
  const narrow = useMedia(NARROW)
  const roomy = !useMedia(DRAWER)
  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  const columns: readonly Column<Account>[] = [
    { id: 'number', header: t('col.number'), slot: 'meta', cell: (row) => <Identifier value={row.accountNo} to={`/accounts/${row.accountNo}`} /> },
    { id: 'customer', header: t('col.customer'), slot: 'primary', cell: (row) => <strong>{row.customerName}</strong> },
    { id: 'product', header: t('col.product'), slot: 'metaEnd', cell: (row) => name('product', row.productCode) },
    // The first three digits of the number say the same where the table is short of room.
    ...(roomy ? [{ id: 'branch', header: t('col.branch'), cell: (row: Account) => name('branch', row.branch) }] : []),
    { id: 'ledger', header: t('col.ledger'), align: 'end', cell: (row) => <Money value={row.ledgerBalance} currency={row.currency} /> },
    { id: 'available', header: t('col.available'), align: 'end', slot: 'amount', cell: (row) => <strong><Money value={narrow && !isTransactional(row) ? row.ledgerBalance : row.availableBalance} currency={row.currency} /></strong> },
    { id: 'currency', header: t('col.currency'), slot: 'amount', cell: (row) => row.currency },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <AccountStatus account={row} /> },
  ]
  return (
    <Page title={t('title')} code="NXACC01" sub={t('sub')}>
      <Sheet busy={query.fetching}>
        <form
          className={styles.search}
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            const only = query.data?.items.length === 1 ? query.data.items[0] : undefined
            if (only) navigate(`/accounts/${only.accountNo}`)
          }}
        >
          <Filter id="account-search" label={t('search')}>
            <TextInput
              id="account-search"
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                change({ query: event.target.value.trim() || undefined })
              }}
            />
          </Filter>
        </form>
        <FilterBar active={[filters.status, filters.product, filters.branch, currency].filter(Boolean).length} onClear={() => change({ status: undefined, product: undefined, branch: undefined, currency: undefined })}>
          <SelectFilter id="account-status" label={t('filter.status')} all={t('filter.status.all')} value={filters.status} options={STATUSES.map((status) => ({ value: status, label: word(`status.${status}`) }))} onChange={(status) => change({ status })} />
          <SelectFilter id="account-product" label={t('filter.product')} all={t('filter.product.all')} value={filters.product} options={PRODUCT_CODES.map((code) => ({ value: code, label: name('product', code) }))} onChange={(product) => change({ product })} />
          <SelectFilter id="account-branch" label={t('filter.branch')} all={t('filter.branch.all')} value={filters.branch} options={branches.branches.filter(({ kind }) => kind === 'BRANCH').map(({ code }) => ({ value: code, label: `${name('branch', code)} ${code}` }))} onChange={(branch) => change({ branch })} />
          <SelectFilter id="account-currency" label={t('filter.currency')} all={t('filter.currency.all')} value={currency} options={CURRENCIES.map((code) => ({ value: code, label: code }))} onChange={(next) => change({ currency: next })} />
        </FilterBar>
        <Ready query={query} permission="account:read">
          {(found) => {
            const matching = currency ? found.items.filter((row) => row.currency === currency) : found.items
            const total = currency ? matching.length : found.total
            const rows = currency ? matching.slice(page * SIZE, (page + 1) * SIZE) : matching
            const cut = currency !== undefined && found.total > WINDOW
            if (total === 0) return <EmptyState title={t('empty.title')}>{t(cut ? 'list.cut' : 'empty.body', { window: WINDOW, total: found.total })}</EmptyState>
            return (
              <Section title={t('list')} note={t('list.count', { count: total })} flush>
                <LedgerTable caption={t('list')} columns={columns} rows={rows} rowKey={(row) => row.accountNo} rowName={(row) => formatAccountNo(row.accountNo)} onOpen={(row) => navigate(`/accounts/${row.accountNo}`)} />
                {cut && <p className={styles.cut}>{t('list.cut', { window: WINDOW, total: found.total })}</p>}
                <Pagination page={page} size={SIZE} total={total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
              </Section>
            )
          }}
        </Ready>
      </Sheet>
    </Page>
  )
}
