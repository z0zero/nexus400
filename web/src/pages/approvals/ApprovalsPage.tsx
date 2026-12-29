import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { common } from '@/i18n/common.id'
import { usePageMessage } from '@/lib/dock'
import { useQueryState } from '@/lib/router'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { ApprovalTable } from './ApprovalTable'

const SIZE = 18
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'] as const
type Status = (typeof STATUSES)[number]

export default function ApprovalsPage() {
  const t = useT(approvals)
  const word = useT(common)
  const { can } = useSession()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const query = useRead('approvals', { status: filters.status as Status | undefined, page, size: SIZE }, { keepPrevious: true })
  const waiting = useRead('approvals', { status: 'PENDING', size: 1 }).data?.total
  usePageMessage(waiting === undefined ? undefined : waiting > 0 ? { text: t('message', { count: waiting }), tone: 'wait' } : { text: t('message.none') })
  return (
    <Page title={t('title')} code="NXAPR01" sub={t(can('approval:read') ? 'sub' : 'sub.own')}>
      <Sheet busy={query.fetching}>
        <FilterBar active={filters.status ? 1 : 0} onClear={() => setFilters({ status: undefined, page: undefined })}>
          <SelectFilter id="approval-status" label={t('filter.status')} all={t('filter.status.all')} value={filters.status} options={STATUSES.map((status) => ({ value: status, label: word(`status.${status}`) }))} onChange={(status) => setFilters({ status, page: undefined })} />
        </FilterBar>
        <Ready query={query} permission="approval:read">
          {(found) =>
            found.total === 0 ? (
              <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
            ) : (
              <Section title={t('list')} note={t('count', { count: found.total })} flush>
                <ApprovalTable rows={found.items} />
                <Pagination page={page} size={SIZE} total={found.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
              </Section>
            )
          }
        </Ready>
      </Sheet>
    </Page>
  )
}
