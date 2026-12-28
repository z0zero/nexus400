import { useState } from 'react'
import branches from '@contracts/catalog/branches.json'
import channels from '@contracts/catalog/channels.json'
import txnCodes from '@contracts/catalog/txn-codes.json'
import type { Journal, ParamsOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { journal } from '@/i18n/journal.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { digitsOnly, formatAccountNo, formatDate } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { LinkButton } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { TextInput } from '@/ui/Field'
import { Filter, FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, LoadingState, Ready } from '@/ui/States'
import { JournalTable } from './JournalTable'
import { TransactionView } from './TransactionView'

const SIZE = 18
const FILTERS = ['date', 'branch', 'type', 'channel', 'status', 'account'] as const

/** Details beside the list, so the reader keeps the place in the tape. */
function Inspector({ row, onClose }: { row: Journal; onClose: () => void }) {
  const t = useT(journal)
  const { data } = useRead('journals/{reference}', { reference: row.reference })
  return (
    <Dialog title={t('transaction', { reference: row.reference })} onClose={onClose} size="side" flush footer={<LinkButton to={`/journal/${row.reference}`}>{t('open')}</LinkButton>}>
      {data ? <TransactionView transaction={data} /> : <LoadingState />}
    </Dialog>
  )
}

export default function JournalPage() {
  const t = useT(journal)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const [filters, setFilters] = useQueryState()
  const [open, setOpen] = useState<Journal>()
  const { data: day } = useRead('system/business-day', {})
  const page = Number(filters.page) || 0
  const query = useRead(
    'journals',
    {
      businessDate: filters.date === 'today' ? day?.businessDate : undefined,
      branch: filters.branch,
      txnCode: filters.type,
      channel: filters.channel,
      status: filters.status,
      accountNo: filters.account,
      page,
      size: SIZE,
    } as ParamsOf<'journals'>,
    { keepPrevious: true },
  )
  usePageMessage({ text: t('message') })

  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  const active = FILTERS.filter((filter) => filters[filter]).length
  return (
    <Page title={t('title')} code="NXJRN01" sub={t('sub')}>
      <Sheet busy={query.fetching}>
        <FilterBar active={active} onClear={() => change(Object.fromEntries(FILTERS.map((filter) => [filter, undefined])))}>
          <SelectFilter id="journal-date" label={t('filter.period')} all={t('filter.period.all')} value={filters.date} options={day ? [{ value: 'today', label: t('filter.period.today', { date: formatDate(day.businessDate, language) }) }] : []} onChange={(date) => change({ date })} />
          <SelectFilter id="journal-branch" label={t('filter.branch')} all={t('filter.branch.all')} value={filters.branch} options={branches.branches.map(({ code }) => ({ value: code, label: `${name('branch', code)} ${code}` }))} onChange={(branch) => change({ branch })} />
          <SelectFilter id="journal-type" label={t('filter.type')} all={t('filter.type.all')} value={filters.type} options={txnCodes.txnCodes.map(({ code }) => ({ value: code, label: name('txn', code) }))} onChange={(type) => change({ type })} />
          <SelectFilter id="journal-channel" label={t('filter.channel')} all={t('filter.channel.all')} value={filters.channel} options={channels.channels.map(({ code }) => ({ value: code, label: name('channel', code) }))} onChange={(channel) => change({ channel })} />
          <SelectFilter id="journal-status" label={t('filter.status')} all={t('filter.status.all')} value={filters.status} options={(['POSTED', 'REVERSED'] as const).map((status) => ({ value: status, label: word(`status.${status}`) }))} onChange={(status) => change({ status })} />
          <Filter id="journal-account" label={t('filter.account')}>
            <TextInput
              key={filters.account ?? ''}
              id="journal-account"
              mono
              inputMode="numeric"
              defaultValue={formatAccountNo(filters.account ?? '')}
              onChange={(event) => {
                const accountNo = digitsOnly(event.target.value)
                if (accountNo.length === 12 || accountNo.length === 0) change({ account: accountNo || undefined })
              }}
            />
          </Filter>
        </FilterBar>
        <Ready query={query} permission="journal:read">
          {(journals) =>
            journals.total === 0 ? (
              <EmptyState title={t('empty.title')}>{t('empty.body')}</EmptyState>
            ) : (
              <Section title={t('entries')} note={t('count', { count: journals.total })} flush>
                <JournalTable rows={journals.items} onOpen={setOpen} currentKey={open?.reference} />
                <Pagination page={page} size={SIZE} total={journals.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
              </Section>
            )
          }
        </Ready>
      </Sheet>
      {open && <Inspector row={open} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}
