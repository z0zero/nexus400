import { useEffect, useRef, useState } from 'react'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { activity } from '@/i18n/activity.id'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDuration, formatTime } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { RecordDialog, RecordOutcome } from '@/pages/audit/RecordDialog'
import type { AuditRecord } from '@/pages/audit/seal'
import { useSealOf } from '@/pages/audit/useSealOf'
import { ActAs } from '@/ui/ActAs'
import { Button, ButtonRow } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { FilterBar, SelectFilter } from '@/ui/FilterBar'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { RowButton } from '@/ui/RowButton'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { TwoLines } from '@/ui/TwoLines'
import styles from './Batch.module.css'
import type { BatchRun } from './cycle'
import { isRefused, jobsOf } from './jobs'
import { isDemoTraffic, sendTraffic, TRAFFIC, type Planned } from './traffic'
import { useBatchWords } from './useBatchWords'

const LATEST = 200
const SIZE = 15
/** Slow enough to watch the commands arrive one by one. */
const PACE_MS = 250
/** Against a server other people send commands too, so the page asks again by itself. */
const POLL_MS = 5000
const FILTERS = ['channel', 'user', 'outcome'] as const
const OUTCOMES = ['POSTED', 'COMPLETED', 'PENDING_APPROVAL', 'REJECTED', 'FAILED'] as const

interface WorkRow {
  key: string
  job: React.ReactNode
  type: string
  doing: string
  commands: number
  refused: number | undefined
  usedMs: number | null
  at: string
  outcome: React.ReactNode
}

/** What an operator looks for first: who is working, on what, and whether it went well. */
function Work({ records }: { records: readonly AuditRecord[] }) {
  const t = useT(activity)
  const name = useNames()
  const words = useBatchWords()
  const { can } = useSession()
  const query = useRead('batch/runs', { size: 5 }, { when: can('batch:read') })
  const runRow = (run: BatchRun): WorkRow => ({
    key: run.runId,
    job: <Identifier value={run.runId} to={`/batch/${run.runId}`} />,
    type: t('work.BATCH'),
    doing: t('work.doing.batch', { kind: words.kind(run.kind), date: words.date(run.businessDate) }),
    commands: run.attemptCount,
    refused: undefined,
    usedMs: run.durationMs,
    at: run.completedAt ?? run.startedAt,
    outcome: <StatusWord code={run.status === 'RUNNING' ? 'POSTING' : run.status} word={run.status === 'RUNNING' ? t('work.RUNNING') : undefined} />,
  })
  const rows = [
    ...(query.data?.items ?? []).map(runRow),
    ...jobsOf(records).map(({ userId, channel, last, ...job }): WorkRow => ({
      ...job,
      key: `${userId} ${channel}`,
      job: <span className="mono">{userId}</span>,
      type: name('channel', channel),
      doing: name('op', last.operation),
      at: last.occurredAt,
      outcome: <RecordOutcome record={last} />,
    })),
  ].sort((left, right) => right.at.localeCompare(left.at))
  const compact = useMedia(COMPACT)
  const columns: readonly Column<WorkRow>[] = [
    { id: 'job', header: t('work.job'), slot: 'primary', cell: (row) => (compact ? <TwoLines second={row.type}>{row.job}</TwoLines> : row.job) },
    ...(compact ? [] : [{ id: 'type', header: t('work.type'), slot: 'metaEnd', cell: (row: WorkRow) => <span className="nowrap">{row.type}</span> } as const]),
    { id: 'doing', header: t('work.doing'), slot: 'meta', cell: (row) => row.doing },
    { id: 'commands', header: t('work.commands'), align: 'end', cell: (row) => row.commands },
    ...(records.length > 0 ? [{ id: 'refused', header: t('work.refused'), align: 'end', cell: (row: WorkRow) => row.refused } as const] : []),
    ...(compact ? [] : [{ id: 'used', header: t('work.used'), align: 'end', slot: 'amount', cell: (row: WorkRow) => row.usedMs !== null && formatDuration(row.usedMs) } as const]),
    { id: 'at', header: t('work.at'), cell: (row) => formatTime(row.at, true) },
    { id: 'outcome', header: t('work.outcome'), slot: 'status', cell: (row) => row.outcome },
  ]
  const seesCommands = can('audit:read')
  // Without any work the page already says that no command has arrived.
  if (rows.length === 0 && seesCommands) return null
  return (
    <Section title={t(seesCommands ? 'work' : 'work.batches')} note={seesCommands ? t('work.note', { count: records.length }) : undefined} flush={rows.length > 0}>
      {rows.length === 0 ? <p>{t('work.none')}</p> : <LedgerTable caption={t('work')} columns={columns} rows={rows} rowKey={({ key }) => key} rowName={({ key }) => key} />}
    </Section>
  )
}

function Commands({ records }: { records: readonly AuditRecord[] }) {
  const t = useT(activity)
  const word = useT(common)
  const name = useNames()
  const { mode } = useSession()
  const sealOf = useSealOf()
  const [filters, setFilters] = useQueryState()
  const [open, setOpen] = useState<AuditRecord>()
  const change = (next: Readonly<Record<string, string | undefined>>) => setFilters({ page: undefined, ...next })
  const found = records.filter(({ channel, userId, outcome }) => channel === (filters.channel ?? channel) && userId === (filters.user ?? userId) && outcome === (filters.outcome ?? outcome))
  const page = Math.min(Number(filters.page) || 0, Math.max(0, Math.ceil(found.length / SIZE) - 1))
  const seen = (field: 'channel' | 'userId') => [...new Set(records.map((record) => record[field]))].sort()
  const compact = useMedia(COMPACT)
  const columns: readonly Column<AuditRecord>[] = [
    { id: 'at', header: t('col.at'), slot: 'meta', cell: (row) => <RowButton onClick={() => setOpen(row)}>{formatTime(row.occurredAt, true)}</RowButton> },
    {
      id: 'operation',
      header: t('col.operation'),
      slot: 'primary',
      cell: (row) => (
        <>
          <strong>{name('op', row.operation)}</strong> {isDemoTraffic(row.requestKey) && <span className={styles.demo}>{t('demo')}</span>}
        </>
      ),
    },
    { id: 'user', header: t('col.user'), slot: 'metaEnd', cell: (row) => <TwoLines second={compact && name('channel', row.channel)}><span className="mono">{row.userId}</span></TwoLines> },
    ...(compact ? [] : [{ id: 'channel', header: t('col.channel'), cell: (row: AuditRecord) => <span className="nowrap">{name('channel', row.channel)}</span> }]),
    {
      id: 'reference',
      header: t('col.reference'),
      cell: (row) =>
        row.reference ? <Identifier value={row.reference} to={`/journal/${row.reference}`} /> : row.approvalId ? <Identifier value={row.approvalId} to={`/approvals/${row.approvalId}`} /> : row.errorCode && <span className="mono">{row.errorCode}</span>,
    },
    { id: 'duration', header: t('col.duration'), align: 'end', slot: 'amount', cell: (row) => formatDuration(row.executionMs) },
    { id: 'outcome', header: t('col.outcome'), slot: 'status', cell: (row) => <RecordOutcome record={row} /> },
  ]
  return (
    <>
      <FilterBar active={FILTERS.filter((filter) => filters[filter]).length} onClear={() => change(Object.fromEntries(FILTERS.map((filter) => [filter, undefined])))}>
        <SelectFilter id="activity-channel" label={t('filter.channel')} all={t('filter.channel.all')} value={filters.channel} options={seen('channel').map((channel) => ({ value: channel, label: name('channel', channel) }))} onChange={(channel) => change({ channel })} />
        <SelectFilter id="activity-user" label={t('filter.user')} all={t('filter.user.all')} value={filters.user} options={seen('userId').map((user) => ({ value: user, label: user }))} onChange={(user) => change({ user })} />
        <SelectFilter id="activity-outcome" label={t('filter.outcome')} all={t('filter.outcome.all')} value={filters.outcome} options={OUTCOMES.map((outcome) => ({ value: outcome, label: word(`status.${outcome}`) }))} onChange={(outcome) => change({ outcome })} />
      </FilterBar>
      {found.length === 0 ? (
        <EmptyState title={t('commands.empty.title')}>{t('commands.empty.body')}</EmptyState>
      ) : (
        <Section
          title={t('commands')}
          note={
            <>
              {t('commands.latest', { count: records.length })}
              <br />
              {mode === 'SIMULATION' && t('commands.timed')}
            </>
          }
          flush
        >
          <LedgerTable caption={t('commands')} columns={columns} rows={found.slice(page * SIZE, (page + 1) * SIZE)} rowKey={(row) => String(row.auditNo)} rowName={(row) => `${formatTime(row.occurredAt, true)} ${row.userId}`} onOpen={setOpen} currentKey={open && String(open.auditNo)} />
          <Pagination page={page} size={SIZE} total={found.length} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
        </Section>
      )}
      {open && <RecordDialog record={open} sealedOn={sealOf(open)} onClose={() => setOpen(undefined)} />}
    </>
  )
}

/** A batch operator may open this page, but only an auditor reads who sent which command. */
function HiddenCommands() {
  const t = useT(activity)
  const { candidatesFor } = useSession()
  return (
    <Section title={t('commands')}>
      <p>{t('commands.hidden')}</p>
      <ActAs users={candidatesFor('audit:read')} />
    </Section>
  )
}

function TrafficDialog({ onSend, onClose }: { onSend: () => void; onClose: () => void }) {
  const t = useT(activity)
  const word = useT(common)
  const name = useNames()
  const columns: readonly Column<Planned>[] = [
    { id: 'operation', header: t('col.operation'), slot: 'primary', cell: (row) => <strong className="nowrap">{name('op', row.operation)}</strong> },
    { id: 'user', header: t('col.user'), slot: 'metaEnd', cell: (row) => <span className="mono">{row.by}</span> },
    { id: 'channel', header: t('col.channel'), cell: (row) => <span className="nowrap">{name('channel', row.channel)}</span> },
    { id: 'shows', header: t('traffic.shows'), slot: 'meta', cell: (row) => t(`lesson.${row.lesson}`) },
  ]
  return (
    <Dialog
      title={t('traffic')}
      size="wide"
      onClose={onClose}
      flush
      footer={
        <ButtonRow>
          <Button look="primary" onClick={onSend}>
            {t('traffic.send', { count: TRAFFIC.length })}
          </Button>
          <Button onClick={onClose}>{word('cancel')}</Button>
        </ButtonRow>
      }
    >
      <div className={styles.form}>
        <p>{t('traffic.body')}</p>
        <p>{t('traffic.state')}</p>
      </div>
      <LedgerTable caption={t('traffic.plan')} columns={columns} rows={TRAFFIC} rowKey={({ lesson }) => lesson} rowName={({ lesson }) => t(`lesson.${lesson}`)} />
    </Dialog>
  )
}

/** Demo traffic in progress. It ends with the page, so nothing keeps posting unseen. */
function useTraffic() {
  const { client, cache } = useBank()
  const [sent, setSent] = useState<number>()
  const [halted, setHalted] = useState<number>()
  const running = useRef<AbortController>(undefined)
  useEffect(() => () => running.current?.abort(), [])
  const start = async () => {
    const controller = new AbortController()
    running.current = controller
    let count = 0
    setSent(count)
    setHalted(undefined)
    const complete = await sendTraffic(client, {
      signal: controller.signal,
      pace: PACE_MS,
      onSent: (latest) => {
        count = latest
        setSent(latest)
        void cache.refresh()
      },
    })
    setSent(undefined)
    if (!complete) setHalted(count)
  }
  return { sent, halted, start, stop: () => running.current?.abort() }
}

export default function ActivityPage() {
  const t = useT(activity)
  const title = useT(nav)
  const { client } = useBank()
  const { can } = useSession()
  const seesCommands = can('audit:read')
  const query = useRead('audit', { size: LATEST }, { when: seesCommands })
  const [asking, setAsking] = useState(false)
  const { sent, halted, start, stop } = useTraffic()
  const { reload } = query
  useEffect(() => {
    if (client.kind !== 'http' || !seesCommands) return
    const timer = setInterval(() => void reload(), POLL_MS)
    return () => clearInterval(timer)
  }, [client, seesCommands, reload])

  const records = query.data?.items ?? []
  usePageMessage(
    sent !== undefined
      ? { text: t('message.sending', { count: sent, total: TRAFFIC.length }), tone: 'wait' }
      : halted !== undefined
        ? { text: t('message.offline', { count: halted, total: TRAFFIC.length }), tone: 'wait' }
        : records.length > 0
        ? { text: t('message', { count: records.length, refused: records.filter(isRefused).length }) }
        : undefined,
  )
  usePrimaryAction(client.demo && seesCommands ? (sent === undefined ? { label: t('traffic'), run: () => setAsking(true) } : { label: t('traffic.stop'), run: stop }) : undefined)

  return (
    <Page title={title('activity')} code="NXACT01" sub={t('sub')}>
      <Sheet>
        {seesCommands ? (
          <Ready query={query} permission="audit:read">
            {({ items, total }) => (
              <>
                <Work records={items} />
                {total === 0 ? <EmptyState title={t('commands.none.title')}>{t('commands.none.body')}</EmptyState> : <Commands records={items} />}
              </>
            )}
          </Ready>
        ) : (
          <>
            <Work records={[]} />
            <HiddenCommands />
          </>
        )}
      </Sheet>
      {asking && (
        <TrafficDialog
          onClose={() => setAsking(false)}
          onSend={() => {
            setAsking(false)
            void start()
          }}
        />
      )}
    </Page>
  )
}
