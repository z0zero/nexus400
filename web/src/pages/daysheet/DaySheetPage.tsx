import type { DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { scopeOf } from '@/data/catalog'
import { useLanguage, useT } from '@/i18n/core'
import { daySheet } from '@/i18n/daySheet.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate, formatDay } from '@/lib/format'
import { navigate, useQueryState } from '@/lib/router'
import { ApprovalTable } from '@/pages/approvals/ApprovalTable'
import { JournalTable } from '@/pages/journal/JournalTable'
import { LinkButton } from '@/ui/Button'
import { cx } from '@/ui/cx'
import { channelColour, seriesColour } from '@/ui/charts/series'
import { Bars } from '@/ui/charts/Plot'
import { StackedBar } from '@/ui/charts/StackedBar'
import { Facts } from '@/ui/Facts'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Position } from '@/ui/Position'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Segments } from '@/ui/Tabs'
import styles from './DaySheet.module.css'

type Overview = DataOf<'overview'>
type Deposits = Overview['depositsByCurrency'][number]

const HOME = 'IDR'
/** Fewer days than this do not make a trend, so the chart waits for them. */
const TREND_DAYS = 3
const REQUESTS = 3
const homeValue = (values: Overview['today']['values']) => values.find(({ currency }) => currency === HOME)?.amount ?? '0.00'

function DepositPosition({ rows }: { rows: readonly Deposits[] }) {
  const t = useT(daySheet)
  const home = rows.find(({ currency }) => currency === HOME)
  if (!home) return null
  return (
    <Section title={t('position')} note={t('position.note')}>
      <Position
        currency={HOME}
        terms={[
          { label: t('opening'), value: home.opening },
          { label: t('credits'), value: home.creditTotal, sign: '+' },
          { label: t('debits'), value: home.debitTotal, sign: '\u2212' },
        ]}
        total={{ label: t('current'), value: home.ledgerBalance }}
      />
    </Section>
  )
}

function ForeignDeposits({ rows }: { rows: readonly Deposits[] }) {
  const t = useT(daySheet)
  const foreign = rows.filter(({ currency }) => currency !== HOME)
  const columns: readonly Column<Deposits>[] = [
    { id: 'currency', header: t('currency'), slot: 'primary', cell: (row) => <strong>{row.currency}</strong> },
    { id: 'accounts', header: t('accounts'), align: 'end', cell: (row) => row.accountCount },
    { id: 'opening', header: t('opening'), align: 'end', cell: (row) => <Money value={row.opening} currency={row.currency} /> },
    { id: 'credits', header: t('credits'), align: 'end', cell: (row) => <Money value={row.creditTotal} currency={row.currency} /> },
    { id: 'debits', header: t('debits'), align: 'end', cell: (row) => <Money value={row.debitTotal} currency={row.currency} /> },
    { id: 'current', header: t('current'), align: 'end', slot: 'amount', cell: (row) => <strong><Money value={row.ledgerBalance} currency={row.currency} /></strong> },
  ]
  if (foreign.length === 0) return null
  return (
    <Section title={t('foreign')} note={t('foreign.note')} flush>
      <LedgerTable caption={t('foreign')} columns={columns} rows={foreign} rowKey={(row) => row.currency} rowName={(row) => row.currency} />
    </Section>
  )
}

/** The overview counts one branch or the bank. The list has no filter by branch, so its rows are picked here. */
function NeedsAction({ overview, branch }: { overview: Overview; branch?: string }) {
  const t = useT(daySheet)
  const { can } = useSession()
  const { pendingApprovals, openExceptions } = overview
  const waiting = useRead('approvals', { status: 'PENDING', size: 200 }, { when: pendingApprovals > 0 })
  const visible = (waiting.data?.items ?? []).filter(({ originBranch }) => !branch || originBranch === branch)
  const rows = visible.slice(0, REQUESTS)
  const more = pendingApprovals - rows.length
  const count = pendingApprovals + openExceptions
  return (
    <Section title={t('action')} note={t('action.count', { count })} flush={rows.length > 0}>
      {count === 0 && <p>{t('action.none')}</p>}
      {rows.length > 0 && <ApprovalTable rows={rows} />}
      {more > 0 && !waiting.fetching && (
        <p className={cx(rows.length > 0 && styles.line)}>
          <span>{t(rows.length === 0 ? 'action.approvals' : visible.length > REQUESTS ? 'action.more' : 'action.others', { count: more })}</span>
          {visible.length > REQUESTS && <LinkButton to="/approvals?status=PENDING">{t('action.all')}</LinkButton>}
        </p>
      )}
      {openExceptions > 0 && (
        <p className={styles.line}>
          <StatusWord code="FAIL" word={t('action.exceptions', { count: openExceptions })} />
          {can('recon:read') && <LinkButton to="/reconciliation">{t('action.open')}</LinkButton>}
        </p>
      )}
    </Section>
  )
}

function Movement({ overview }: { overview: Overview }) {
  const t = useT(daySheet)
  const name = useNames()
  const language = useLanguage()
  const { today, dailyVolume, lastJournals, businessDate } = overview
  const channels = today.byChannel.map(({ channel, values }) => ({ id: channel, label: name('channel', channel), value: homeValue(values), colour: channelColour(channel) })).filter(({ value }) => value !== '0.00')
  return (
    <>
      <Section title={t('channels')} note={t('channels.note')}>
        {channels.length > 0 ? <StackedBar label={t('channels.label')} currency={HOME} parts={channels} /> : <p>{t('channels.empty')}</p>}
      </Section>
      {dailyVolume.length >= TREND_DAYS && (
        <Section title={t('volume')} note={t('volume.note', { count: dailyVolume.length })}>
          <Bars
            label={t('volume')}
            unit={t('volume.unit')}
            categoryHeader={t('volume.date')}
            categories={dailyVolume.map((day) => formatDate(day.businessDate, language))}
            ticks={dailyVolume.map((day) => formatDay(day.businessDate, language))}
            series={[{ id: 'journals', label: t('volume.series'), colour: seriesColour(1), values: dailyVolume.map((day) => day.journalCount), texts: dailyVolume.map((day) => String(day.journalCount)) }]}
          />
        </Section>
      )}
      <Section title={t('journals')} note={t('journals.count', { count: today.journalCount })} actions={<LinkButton to="/journal">{t('journals.all')}</LinkButton>} flush>
        <JournalTable rows={lastJournals} timeOnly={lastJournals.every((row) => row.businessDate === businessDate)} onOpen={(row) => navigate(`/journal/${row.reference}`)} />
      </Section>
    </>
  )
}

function BusinessDay() {
  const t = useT(daySheet)
  const name = useNames()
  const language = useLanguage()
  const query = useRead('system/business-day', {})
  return (
    <Ready query={query}>
      {(day) => (
        <Section title={t('day')} note={day.isYearEnd ? t('day.yearEnd') : day.isMonthEnd ? t('day.monthEnd') : undefined}>
          <Facts
            items={[
              { label: t('day.date'), value: formatDate(day.businessDate, language) },
              { label: t('day.state'), value: name('day', day.state) },
              { label: t('day.next'), value: formatDate(day.nextBusinessDate, language) },
              { label: t('day.batch'), value: t('day.batchFor', { kind: name('batch', day.requiredBatch.kind), date: formatDate(day.requiredBatch.businessDate, language) }) },
            ]}
          />
        </Section>
      )}
    </Ready>
  )
}

export default function DaySheetPage() {
  const t = useT(daySheet)
  const name = useNames()
  const { user, can } = useSession()
  const [query, setQuery] = useQueryState()
  const visible = can('journal:read')
  const branch = user?.branch ?? '001'
  // Staff of one branch start with their branch, bank-wide roles with the whole bank.
  const own = user !== undefined && scopeOf(user.role) !== 'BANK'
  const all = own ? query.scope === 'all' : true
  const overview = useRead('overview', all ? {} : { branch }, { when: visible, keepPrevious: true })
  const waiting = overview.data && overview.data.pendingApprovals + overview.data.openExceptions

  usePageMessage(waiting === undefined ? undefined : waiting > 0 ? { text: t('message.waiting', { count: waiting }), tone: 'wait' } : { text: t('message.clear') })
  usePrimaryAction(can('transfer:post') ? { label: name('op', 'TRANSFER_INTERNAL'), run: () => navigate('/transfer') } : undefined)

  return (
    <Page
      title={t('title')}
      code="NXDAY01"
      sub={t('sub')}
      tools={
        own && visible && (
          <Segments
            label={t('scope')}
            value={all ? 'all' : 'own'}
            options={[
              { value: 'own', label: `${name('branch', branch)} ${branch}` },
              { value: 'all', label: t('scope.all') },
            ]}
            onChange={(scope) => setQuery({ scope: scope === 'all' ? 'all' : undefined })}
          />
        )
      }
    >
      <Sheet busy={overview.fetching}>
        {visible && (
          <Ready query={overview} permission="journal:read">
            {(data) => (
              <>
                <DepositPosition rows={data.depositsByCurrency} />
                <NeedsAction overview={data} branch={all ? undefined : branch} />
                <Movement overview={data} />
                <ForeignDeposits rows={data.depositsByCurrency} />
              </>
            )}
          </Ready>
        )}
        <BusinessDay />
      </Sheet>
    </Page>
  )
}
