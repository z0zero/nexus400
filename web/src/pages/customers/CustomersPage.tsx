import { useBank } from '@/data/context'
import type { Customer, ParamsOf } from '@/data/contract'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { navigate, useQueryState } from '@/lib/router'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { BranchFilter } from '@/ui/ScopeFilter'
import { SearchBox } from '@/ui/SearchBox'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { RISKS } from './rules'

const SIZE = 18

export default function CustomersPage() {
  const t = useT(customers)
  const name = useNames()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const params = { query: filters.query, branch: filters.branch, risk: filters.risk, page, size: SIZE } as ParamsOf<'customers'>
  const query = useRead('customers', params, { keepPrevious: true })
  const openOnly = async () => {
    const found = (await readFresh(client, 'customers', { ...params, page: 0 }))?.items ?? []
    if (found.length === 1) navigate(`/customers/${found[0]!.cifNo}`)
  }
  const { client } = useBank()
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
        <SearchBox id="customer-search" label={t('search')} value={filters.query} onChange={(text) => change({ query: text })} onEnter={openOnly} />
        <FilterBar active={[filters.branch, filters.risk].filter(Boolean).length} onClear={() => change({ branch: undefined, risk: undefined })}>
          <BranchFilter id="customer-branch" customers value={filters.branch} onChange={(branch) => change({ branch })} />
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
