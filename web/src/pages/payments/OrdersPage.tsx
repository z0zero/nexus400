import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import type { ParamsOf } from '@/data/contract'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { payments as words } from '@/i18n/payments.id'
import { usePageMessage } from '@/lib/dock'
import { navigate, useQueryState } from '@/lib/router'
import { useKeys } from '@/lib/keys'
import { LinkButton } from '@/ui/Button'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { OrderTable } from './tables'

const SIZE = 18
const STATUSES = ['IN_DOUBT', 'SENT', 'SETTLED', 'REJECTED'] as const

/** How many orders still have no final answer, for the message line and the start page. */
export function useOpenOrders() {
  const { can } = useSession()
  const when = can('journal:read')
  const sent = useRead('payments/orders', { status: 'SENT', size: 5 }, { when })
  const doubt = useRead('payments/orders', { status: 'IN_DOUBT', size: 5 }, { when })
  const known = sent.data !== undefined && doubt.data !== undefined
  const status = doubt.data?.total ? 'IN_DOUBT' : 'SENT'
  return { known, status, count: (sent.data?.total ?? 0) + (doubt.data?.total ?? 0), orders: [...(doubt.data?.items ?? []), ...(sent.data?.items ?? [])], query: doubt }
}

export default function OrdersPage() {
  const t = useT(words)
  const word = useT(common)
  const { can } = useSession()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const query = useRead('payments/orders', { status: filters.status, page, size: SIZE } as ParamsOf<'payments/orders'>, { keepPrevious: true })
  const open = useOpenOrders()
  usePageMessage(open.known ? (open.count > 0 ? { text: t('orders.open', { count: open.count }), tone: 'unknown' } : { text: t('orders.allDone'), tone: 'ok' }) : undefined)
  useKeys(can('payment:post') ? [{ key: 'F6', label: t('EXTERNAL_TRANSFER.again'), run: () => navigate('/payments/transfer') }] : [])
  return (
    <Page title={t('orders')} code="NXPAY07" sub={t('orders.sub')} tools={can('payment:post') && <LinkButton to="/payments/transfer">{t('EXTERNAL_TRANSFER.again')}</LinkButton>}>
      <Sheet busy={query.fetching}>
        <FilterBar active={filters.status ? 1 : 0} onClear={() => setFilters({ status: undefined, page: undefined })}>
          <SelectFilter id="order-status" label={t('status')} all={t('orders.any')} value={filters.status} options={STATUSES.map((status) => ({ value: status, label: word(`status.${status}`) }))} onChange={(status) => setFilters({ status, page: undefined })} />
        </FilterBar>
        <Ready query={query} permission="journal:read">
          {({ items, total }) =>
            total === 0 ? (
              <EmptyState title={t(filters.status ? 'orders.noneFiltered' : 'orders.none')}>{t(filters.status ? 'orders.noneFilteredBody' : 'orders.noneBody')}</EmptyState>
            ) : (
              <Section title={t('orders')} note={t('orders.count', { count: total })} flush>
                <OrderTable caption={t('orders')} orders={items} />
                <Pagination page={page} size={SIZE} total={total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
              </Section>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
