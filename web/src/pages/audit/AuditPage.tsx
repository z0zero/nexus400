import { useState } from 'react'
import operations from '@contracts/catalog/operations.json'
import type { ParamsOf, Schemas } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { audit } from '@/i18n/audit.id'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { formatDate, formatTime } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { LinkButton } from '@/ui/Button'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { RowButton } from '@/ui/RowButton'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { TwoLines } from '@/ui/TwoLines'
import { RecordDialog, RecordOutcome } from './RecordDialog'
import type { AuditRecord } from './seal'
import { useSealOf } from './useSealOf'

const SIZE = 18
const OUTCOMES: readonly Schemas['CommandStatus'][] = ['POSTED', 'COMPLETED', 'PENDING_APPROVAL', 'REJECTED', 'FAILED']
/** ATM, mobile, web and the payment rails send as one identity of the seed. It is no person, so the session does not list it. */
const CHANNEL_USER = 'SVCCHNL'
const FILTERS = ['date', 'user', 'operation', 'outcome'] as const

export default function AuditPage() {
  const t = useT(audit)
  const title = useT(nav)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const { users } = useSession()
  const [filters, setFilters] = useQueryState()
  const [open, setOpen] = useState<AuditRecord>()
  const page = Number(filters.page) || 0
  const { data: day } = useRead('system/business-day', {})
  const { data: seals } = useRead('audit/seals', { size: 200 })
  const sealOf = useSealOf()
  const query = useRead(
    'audit',
    { from: filters.date, to: filters.date, user: filters.user, operation: filters.operation, outcome: filters.outcome, page, size: SIZE } as ParamsOf<'audit'>,
    { keepPrevious: true },
  )
  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  const active = FILTERS.filter((filter) => filters[filter]).length
  usePageMessage(query.data && { text: query.data.total ? t('message') : `${t(active ? 'empty.title' : 'none.title')}.` })
  const dates = [...new Set([day?.businessDate, ...(seals?.items ?? []).map(({ businessDate }) => businessDate)].filter((date) => date !== undefined))]

  const compact = useMedia(COMPACT)
  const columns: readonly Column<AuditRecord>[] = [
    { id: 'no', header: t('col.no'), width: '84px', cell: (row) => <RowButton label={t('record', { no: row.auditNo })} onClick={() => setOpen(row)}>{row.auditNo}</RowButton> },
    { id: 'at', header: t('col.at'), slot: 'meta', cell: (row) => (compact ? <TwoLines second={formatTime(row.occurredAt, true)}><span className="nowrap">{formatDate(row.businessDate, language)}</span></TwoLines> : <span className="nowrap">{`${formatDate(row.businessDate, language)}, ${formatTime(row.occurredAt, true)}`}</span>) },
    { id: 'operation', header: t('col.operation'), slot: 'primary', cell: (row) => <strong>{name('op', row.operation)}</strong> },
    { id: 'user', header: t('col.user'), slot: 'metaEnd', cell: (row) => <TwoLines second={compact && name('channel', row.channel)}><span className="mono">{row.userId}</span></TwoLines> },
    ...(compact ? [] : [{ id: 'channel', header: t('col.channel'), cell: (row: AuditRecord) => name('channel', row.channel) }]),
    {
      id: 'reference',
      header: t('col.reference'),
      slot: 'amount',
      cell: (row) => (row.reference ? <Identifier value={row.reference} to={`/journal/${row.reference}`} /> : row.approvalId && <Identifier value={row.approvalId} to={`/approvals/${row.approvalId}`} />),
    },
    ...(compact ? [] : [{ id: 'message', header: t('col.message'), cell: (row: AuditRecord) => row.errorCode && <span className="mono">{row.errorCode}</span> }]),
    { id: 'outcome', header: t('col.outcome'), slot: 'status', cell: (row) => <TwoLines second={compact && row.errorCode && <span className="mono">{row.errorCode}</span>}><RecordOutcome record={row} /></TwoLines> },
  ]
  return (
    <Page title={title('audit')} code="NXAUD01" sub={t('sub')} tools={<LinkButton to="/audit/seals">{t('seals.open')}</LinkButton>}>
      <Sheet busy={query.fetching}>
        <FilterBar active={active} onClear={() => change(Object.fromEntries(FILTERS.map((filter) => [filter, undefined])))}>
          <SelectFilter id="audit-date" label={t('filter.date')} all={t('filter.date.all')} value={filters.date} options={dates.map((date) => ({ value: date, label: formatDate(date, language) }))} onChange={(date) => change({ date })} />
          <SelectFilter id="audit-user" label={t('filter.user')} all={t('filter.user.all')} value={filters.user} options={[...users.map((user) => ({ value: user.userId, label: `${user.name}, ${user.userId}` })), { value: CHANNEL_USER, label: `${t('filter.user.channels')}, ${CHANNEL_USER}` }]} onChange={(user) => change({ user })} />
          <SelectFilter id="audit-operation" label={t('filter.operation')} all={t('filter.operation.all')} value={filters.operation} options={operations.operations.map(({ code }) => ({ value: code, label: name('op', code) }))} onChange={(operation) => change({ operation })} />
          <SelectFilter id="audit-outcome" label={t('filter.outcome')} all={t('filter.outcome.all')} value={filters.outcome} options={OUTCOMES.map((outcome) => ({ value: outcome, label: word(`status.${outcome}`) }))} onChange={(outcome) => change({ outcome })} />
        </FilterBar>
        <Ready query={query} permission="audit:read">
          {(found) =>
            found.total === 0 ? (
              active > 0 ? (
                <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
              ) : (
                <EmptyState title={t('none.title')} action={<LinkButton to="/activity">{t('none.action')}</LinkButton>}>
                  {t('none.body')}
                </EmptyState>
              )
            ) : (
              <Section title={t('records')} note={t('records.count', { count: found.total })} flush>
                <LedgerTable caption={t('records')} columns={columns} rows={found.items} rowKey={(row) => String(row.auditNo)} rowName={(row) => t('record', { no: row.auditNo })} onOpen={setOpen} currentKey={open && String(open.auditNo)} />
                <Pagination page={page} size={SIZE} total={found.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
              </Section>
            )
          }
        </Ready>
      </Sheet>
      {open && <RecordDialog record={open} sealedOn={sealOf(open)} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}
