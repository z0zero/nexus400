import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { add } from '@/lib/money'
import { navigate, useQueryState } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { OwnRequests } from '@/ui/posting/OwnRequests'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Segments } from '@/ui/Tabs'
import { LoanState } from './LoanState'
import { nextInstalment, type Loan } from './rules'

const REQUESTS = ['LOAN_ORIGINATE', 'LOAN_REPAY', 'LOAN_PAYOFF'] as const

/** The largest page of the contract. The filter works on what is loaded, so a page has to hold as much as possible. */
const SIZE = 200

function LoanTable({ rows, businessDate }: { rows: readonly Loan[]; businessDate: string }) {
  const t = useT(loans)
  const language = useLanguage()
  const narrow = useMedia(NARROW)
  const columns: readonly Column<Loan>[] = [
    { id: 'loan', header: t('col.loan'), slot: 'metaEnd', cell: (row) => <Identifier value={row.accountNo} to={`/loans/${row.accountNo}`} /> },
    { id: 'customer', header: t('col.customer'), slot: 'primary', cell: (row) => row.customerName },
    { id: 'outstanding', header: t('col.outstanding'), slot: 'amount', align: 'end', cell: (row) => <Money value={row.outstanding} currency="IDR" /> },
    {
      id: 'next',
      header: t('col.next'),
      slot: 'meta',
      cell: (row) => {
        const next = nextInstalment(row, businessDate)
        const date = next && formatDate(next.dueDate, language)
        return date && <span className="nowrap">{narrow ? t('next.on', { date }) : date}</span>
      },
    },
    {
      id: 'nextAmount',
      header: t('col.nextAmount'),
      align: 'end',
      cell: (row) => {
        const next = nextInstalment(row, businessDate)
        return next && <Money value={next.total} currency="IDR" />
      },
    },
    { id: 'state', header: t('col.state'), slot: 'status', cell: (row) => <LoanState loan={row} businessDate={businessDate} /> },
  ]
  return <LedgerTable caption={t('list')} columns={columns} rows={rows} rowKey={(row) => row.accountNo} rowName={(row) => row.customerName} onOpen={(row) => navigate(`/loans/${row.accountNo}`)} />
}

export default function LoansPage() {
  const t = useT(loans)
  const { can } = useSession()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const { data: day } = useRead('system/business-day', {})
  const query = useRead('loans', { page, size: SIZE }, { keepPrevious: true })
  const onlyDue = filters.show === 'due'
  const due = query.data?.items.filter(({ dueCount }) => dueCount > 0) ?? []
  const officer = can('loan:originate')

  usePageMessage(query.data && (due.length > 0 ? { text: t('message.due', { count: due.length }), tone: 'fail' } : { text: t('message.none') }))
  usePrimaryAction(officer ? { label: t('new'), run: () => navigate('/loans/new') } : undefined)

  return (
    <Page
      title={t('title')}
      code="NXLON01"
      sub={t('sub')}
      tools={
        <Segments
          label={t('show')}
          value={onlyDue ? 'due' : 'all'}
          options={[
            { value: 'all', label: t('show.all') },
            { value: 'due', label: t('show.due') },
          ]}
          onChange={(show) => setFilters({ show: show === 'due' ? 'due' : undefined })}
        />
      }
    >
      <OwnRequests operations={REQUESTS} />
      <Sheet busy={query.fetching}>
        <Ready query={query} permission="loan:read">
          {({ items, total }) => {
            if (total === 0) return <EmptyState title={t('list.empty')}>{t('list.emptyBody')}</EmptyState>
            const rows = onlyDue ? due : items
            return (
              <>
                <Section title={t('book')} note={total > items.length ? t('book.part', { count: items.length, total }) : t('book.note')}>
                  <Facts
                    items={[
                      { label: t('book.outstanding'), value: <strong><Money value={add(...items.map(({ outstanding }) => outstanding))} currency="IDR" /></strong> },
                      { label: t('book.active'), value: items.filter(({ status }) => status === 'ACTIVE').length },
                      { label: t('book.dueLoans'), value: due.length },
                      { label: t('book.dueInstalments'), value: due.reduce((sum, { dueCount }) => sum + dueCount, 0) },
                    ]}
                  />
                </Section>
                {rows.length === 0 ? (
                  <EmptyState title={t('list.noneDue')}>{t('list.noneDueBody')}</EmptyState>
                ) : (
                  <Section title={t('list')} note={<>{t('list.count', { count: rows.length })}{!officer && <><br />{t('new.who')}</>}</>} flush>
                    {day && <LoanTable rows={rows} businessDate={day.businessDate} />}
                    <Pagination page={page} size={SIZE} total={total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
                  </Section>
                )}
              </>
            )
          }}
        </Ready>
      </Sheet>
    </Page>
  )
}
