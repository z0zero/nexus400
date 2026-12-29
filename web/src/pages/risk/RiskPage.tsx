import { authorityOf } from '@/data/catalog'
import type { ParamsOf } from '@/data/contract'
import { useParameters } from '@/data/parameters'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { risk } from '@/i18n/risk.id'
import { usePageMessage } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { compare, formatMoneyWithSymbol } from '@/lib/money'
import { navigate, useQueryState } from '@/lib/router'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { startTransferFrom } from '@/pages/transfer/desk'
import { Button } from '@/ui/Button'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { wholeNumbers } from '@/ui/wholeNumbers'
import { countsJournals, RULES, type RiskFlag } from './evidence'
import { FlagStatus, Limit } from './parts'
import styles from './Risk.module.css'

const SIZE = 18
const STATUSES = ['OPEN', 'CLEARED', 'ESCALATED'] as const
/** The seeded customer rated high risk, for the first flag of a visitor. */
const HIGH_RISK_ACCOUNT = '003410000001'

function Rules() {
  const t = useT(risk)
  const parameters = useParameters()
  const columns: readonly Column<(typeof RULES)[number]>[] = [
    { id: 'rule', header: t('col.rule'), slot: 'primary', brief: ({ rule }) => <strong>{t(`rule.${rule}`)}</strong>, cell: ({ rule }) => <strong className="nowrap">{t(`rule.${rule}`)}</strong> },
    { id: 'when', header: t('rules.when'), slot: 'meta', cell: ({ rule }) => t(`when.${rule}`) },
    { id: 'limit', header: t('rules.limit'), align: 'end', slot: 'amount', cell: ({ rule, parameter }) => <Limit rule={rule} value={parameters?.get(parameter)?.value} /> },
  ]
  return (
    <Section title={t('rules')} note={t('rules.note')} flush>
      <LedgerTable caption={t('rules')} columns={columns} rows={RULES} rowKey={({ rule }) => rule} rowName={({ rule }) => t(`rule.${rule}`)} />
      <p className={styles.under}>{t('rules.parameters')}</p>
    </Section>
  )
}

/** No role that reads flags may transfer, so the demo offers somebody whose authority covers the amount. */
function FirstFlag() {
  const t = useT(risk)
  const { actAs, candidatesFor } = useSession()
  const limit = useParameters()?.get('risk.highRiskCif.idr')?.value
  const sender = limit && candidatesFor('transfer:post').find(({ role }) => compare(authorityOf(role, 'IDR'), limit) >= 0)
  const open = actAs && sender && {
    label: t('flags.none.open', { name: sender.name }),
    run: () => {
      startTransferFrom(sender.userId, formatAccountNo(HIGH_RISK_ACCOUNT))
      actAs(sender.userId)
      navigate('/transfer')
    },
  }
  return (
    <EmptyState title={t('flags.none')} action={open && <Button onClick={open.run}>{open.label}</Button>}>
      {limit && wholeNumbers(t('flags.none.how', { amount: formatMoneyWithSymbol(limit, 'IDR'), account: formatAccountNo(HIGH_RISK_ACCOUNT) }))}
    </EmptyState>
  )
}

export default function RiskPage() {
  const t = useT(risk)
  const title = useT(nav)
  const language = useLanguage()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const query = useRead('risk/flags', { status: filters.status, page, size: SIZE } as ParamsOf<'risk/flags'>, { keepPrevious: true })
  const waiting = useRead('risk/flags', { status: 'OPEN', size: 1 }).data?.total
  usePageMessage(waiting === undefined ? undefined : waiting > 0 ? { text: t('message', { count: waiting }), tone: 'wait' } : { text: t('message.none') })

  const compact = useMedia(COMPACT)
  const all: readonly Column<RiskFlag>[] = [
    { id: 'flag', header: t('col.flag'), slot: 'metaEnd', cell: (row) => <Identifier value={row.flagId} to={`/risk/${row.flagId}`} /> },
    { id: 'rule', header: t('col.rule'), slot: 'primary', cell: (row) => <strong>{t(`rule.${row.rule}`)}</strong> },
    { id: 'account', header: t('col.account'), slot: 'meta', cell: (row) => row.accountNo && <Identifier value={row.accountNo} /> },
    { id: 'date', header: t('col.date'), cell: (row) => <span className="nowrap">{formatDate(row.businessDate, language)}</span> },
    { id: 'journal', header: t('col.journal'), cell: (row) => <Identifier value={row.reference} to={`/journal/${row.reference}`} /> },
    // The rule that counts debits is not about an amount, and its account can hold another currency.
    { id: 'amount', header: t('col.amount'), align: 'end', slot: 'amount', cell: (row) => !countsJournals(row.rule) && <Money value={row.amount} currency="IDR" /> },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <FlagStatus status={row.status} /> },
  ]
  // A tablet has no room for the journal. The page of the flag lists every journal that counted.
  const columns = compact ? all.filter(({ id }) => id !== 'journal') : all
  return (
    <Page title={title('risk')} code="NXRSK01" sub={t('sub')}>
      <Sheet busy={query.fetching}>
        <Ready query={query} permission="risk:read">
          {(found) => (
            <>
              {(found.total > 0 || filters.status) && (
                <FilterBar active={filters.status ? 1 : 0} onClear={() => setFilters({ status: undefined, page: undefined })}>
                  <SelectFilter id="risk-status" label={t('filter.status')} all={t('filter.status.all')} value={filters.status} options={STATUSES.map((status) => ({ value: status, label: t(`status.${status}`) }))} onChange={(status) => setFilters({ status, page: undefined })} />
                </FilterBar>
              )}
              {found.total > 0 ? (
                <Section title={t('flags')} note={t('flags.count', { count: found.total })} flush>
                  <LedgerTable caption={t('flags')} columns={columns} rows={found.items} rowKey={(row) => row.flagId} rowName={(row) => t('flag', { id: row.flagId })} onOpen={(row) => navigate(`/risk/${row.flagId}`)} />
                  <Pagination page={page} size={SIZE} total={found.total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
                </Section>
              ) : filters.status ? (
                <EmptyState title={t('flags.empty.title')}>{t('flags.empty.body')}</EmptyState>
              ) : (
                <div className={styles.first}>
                  <FirstFlag />
                </div>
              )}
              <Rules />
            </>
          )}
        </Ready>
      </Sheet>
    </Page>
  )
}
