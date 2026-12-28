import { useState } from 'react'
import branches from '@contracts/catalog/branches.json'
import type { Customer, ParamsOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { navigate, useQueryState } from '@/lib/router'
import { TextInput } from '@/ui/Field'
import { Filter, FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { RISKS } from './rules'
import styles from './Customers.module.css'

const SIZE = 18

export default function CustomersPage() {
  const t = useT(customers)
  const name = useNames()
  const [filters, setFilters] = useQueryState()
  const [search, setSearch] = useState(filters.query ?? '')
  const page = Number(filters.page) || 0
  const query = useRead('customers', { query: filters.query, branch: filters.branch, risk: filters.risk, page, size: SIZE } as ParamsOf<'customers'>, { keepPrevious: true })
  const { can } = useSession()
  const registers = can('cif:write')
  const register = () => navigate('/customers/new')
  usePageMessage({ text: t(registers ? 'message.register' : 'message') })
  usePrimaryAction(registers ? { label: t('register'), run: register } : undefined)
  useKeys(registers ? [{ key: 'F6', label: t('register'), run: register }] : [])

  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  const columns: readonly Column<Customer>[] = [
    { id: 'name', header: t('col.name'), slot: 'primary', cell: (row) => <strong>{row.name}</strong> },
    { id: 'cif', header: t('col.cif'), slot: 'meta', cell: (row) => <Identifier value={row.cifNo} to={`/customers/${row.cifNo}`} /> },
    { id: 'type', header: t('col.type'), cell: (row) => name('customerType', row.type) },
    { id: 'branch', header: t('col.branch'), slot: 'amount', cell: (row) => name('branch', row.branch) },
    { id: 'risk', header: t('col.risk'), slot: 'metaEnd', cell: (row) => name('risk', row.riskRating) },
    { id: 'accounts', header: t('col.accounts'), align: 'end', cell: (row) => row.accountCount },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} /> },
  ]
  return (
    <Page title={t('title')} code="NXCIF01" sub={t('sub')}>
      <Sheet busy={query.fetching}>
        {/* The search is the task of this page, so it never folds away with the filters. */}
        <form
          className={styles.search}
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            const only = query.data?.items.length === 1 ? query.data.items[0] : undefined
            if (only) navigate(`/customers/${only.cifNo}`)
          }}
        >
          <Filter id="customer-search" label={t('search')}>
            <TextInput
              id="customer-search"
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                change({ query: event.target.value.trim() || undefined })
              }}
            />
          </Filter>
        </form>
        <FilterBar active={[filters.branch, filters.risk].filter(Boolean).length} onClear={() => change({ branch: undefined, risk: undefined })}>
          <SelectFilter id="customer-branch" label={t('branch')} all={t('branch.all')} value={filters.branch} options={branches.branches.map(({ code }) => ({ value: code, label: `${name('branch', code)} ${code}` }))} onChange={(branch) => change({ branch })} />
          <SelectFilter id="customer-risk" label={t('risk')} all={t('risk.all')} value={filters.risk} options={RISKS.map((risk) => ({ value: risk, label: name('risk', risk) }))} onChange={(risk) => change({ risk })} />
        </FilterBar>
        <Ready query={query} permission="cif:read">
          {(found) =>
            found.total === 0 ? (
              <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
            ) : (
              <Section title={t('list')} note={t('count', { count: found.total })} flush>
                <LedgerTable caption={t('list')} columns={columns} rows={found.items} rowKey={(row) => row.cifNo} rowName={(row) => row.name} onOpen={(row) => navigate(`/customers/${row.cifNo}`)} />
                <Pagination page={page} size={SIZE} total={found.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
              </Section>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
