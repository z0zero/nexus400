import { useState } from 'react'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { batch } from '@/i18n/batch.id'
import { useLanguage, useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDateTime, formatDuration } from '@/lib/format'
import { navigate, useQueryState } from '@/lib/router'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { DayLine } from '@/ui/DayLine'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pagination } from '@/ui/Pagination'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { TwoLines } from '@/ui/TwoLines'
import styles from './Batch.module.css'
import { cycleOf, lastBeforeStart, type BatchRun, type CycleStop, type StopState } from './cycle'
import { RunDialog, type RunDialogProps } from './RunDialog'
import { CompletedSteps, PlannedSteps } from './StepTables'
import { useBatchWords } from './useBatchWords'

const SIZE = 10
const LOOK = { DONE: 'COMPLETED', NEXT: 'POSTING', STOPPED: 'FAILED', RUNNING: 'POSTING', WAITING: 'DRAFT', NOT_DUE: 'INACTIVE' } as const satisfies Record<StopState, string>

/** The four batches of this business day with their dates, and why each one can or cannot run. */
function Cycle({ stops }: { stops: readonly CycleStop[] }) {
  const t = useT(batch)
  const words = useBatchWords()
  const { can } = useSession()
  const why = ({ kind, businessDate, state }: CycleStop) => {
    const values = { date: words.date(businessDate), kind: words.kindInText(lastBeforeStart(stops)) }
    return t(state === 'NOT_DUE' && kind !== 'EOD' && kind !== 'SOD' ? `why.${kind}.later` : `why.${kind}`, values)
  }
  return (
    <>
      <DayLine label={t('day.line')} stops={stops.map((stop) => ({ id: stop.kind, name: words.kind(stop.kind), status: LOOK[stop.state], word: t(`stop.${stop.state}`), detail: why(stop), restart: stop.state === 'STOPPED' }))} />
      <p className={styles.rule}>
        {t('rule')} {!can('batch:run') && t('readOnly')}
      </p>
    </>
  )
}

function StoppedRun({ runId }: { runId: string }) {
  const query = useRead('batch/runs/{runId}', { runId })
  return <Ready query={query}>{(run) => <CompletedSteps run={run} />}</Ready>
}

function Runs() {
  const t = useT(batch)
  const words = useBatchWords()
  const language = useLanguage()
  const { users } = useSession()
  const [filters, setFilters] = useQueryState()
  const page = Number(filters.page) || 0
  const query = useRead('batch/runs', { page, size: SIZE }, { keepPrevious: true })
  const compact = useMedia(COMPACT)
  const all: readonly Column<BatchRun>[] = [
    { id: 'batch', header: t('run.batch'), slot: 'primary', cell: ({ kind }) => <strong className="nowrap">{words.kind(kind)}</strong> },
    { id: 'date', header: t('run.date'), slot: 'meta', cell: ({ businessDate }) => <span className="nowrap">{words.date(businessDate)}</span> },
    { id: 'id', header: t('run.id'), slot: 'metaEnd', cell: ({ runId }) => <Identifier value={runId} to={`/batch/${runId}`} /> },
    { id: 'by', header: t('run.by'), cell: ({ startedBy, startedAt }) => <TwoLines second={compact && <span className="nowrap">{formatDateTime(startedAt, language)}</span>}>{users.find(({ userId }) => userId === startedBy)?.name ?? startedBy}</TwoLines> },
    { id: 'at', header: t('run.at'), cell: ({ startedAt }) => <span className="nowrap">{formatDateTime(startedAt, language)}</span> },
    { id: 'attempts', header: t('run.attempts'), align: 'end', cell: ({ attemptCount }) => attemptCount },
    { id: 'duration', header: t('run.duration'), align: 'end', cell: ({ durationMs }) => durationMs !== null && formatDuration(durationMs) },
    { id: 'status', header: t('run.status'), slot: 'status', cell: ({ status }) => <StatusWord code={status === 'RUNNING' ? 'POSTING' : status} word={status === 'RUNNING' ? t('status.RUNNING') : undefined} /> },
  ]
  // A tablet has no room for these columns. The start moves below the name, and the page of the run shows the others.
  const columns = compact ? all.filter(({ id }) => id !== 'at' && id !== 'attempts' && id !== 'duration') : all
  return (
    <Ready query={query}>
      {({ items, total }) => (
        <Section title={t('runs')} note={t('runs.count', { count: total })} flush={total > 0}>
          {total === 0 ? (
            <p>{t('runs.none')}</p>
          ) : (
            <>
              <LedgerTable caption={t('runs')} columns={columns} rows={items} rowKey={({ runId }) => runId} rowName={({ runId }) => runId} onOpen={({ runId }) => navigate(`/batch/${runId}`)} />
              <Pagination page={page} size={SIZE} total={total} onPage={(next) => setFilters({ page: next ? String(next) : undefined })} />
            </>
          )}
        </Section>
      )}
    </Ready>
  )
}

export default function BatchPage() {
  const t = useT(batch)
  const title = useT(nav)
  const words = useBatchWords()
  const { can } = useSession()
  /** The run the dialog was opened for. The next one is another batch as soon as this one is complete. */
  const [asked, ask] = useState<Omit<RunDialogProps, 'onClose'>>()
  const day = useRead('system/business-day', {})
  // The newest runs hold every batch of the current business day.
  const recent = useRead('batch/runs', { size: 5 })
  const required = day.data?.requiredBatch
  const unfinished = recent.data?.items.find(({ status }) => status !== 'COMPLETED')
  const detail = useRead('batch/runs/{runId}', { runId: unfinished?.runId ?? '' }, { when: unfinished !== undefined })
  const resumeAt = unfinished && detail.data?.steps.find(({ status }) => status !== 'COMPLETED')?.step
  const text = required && { kind: words.kindInText(required.kind), date: words.date(required.businessDate) }

  usePageMessage(
    required && recent.data && (unfinished ? { text: t('message.stopped', { ...text, kind: words.kind(required.kind) }), tone: 'fail', code: 'NXB1703' } : { text: t('message.next', text) }),
  )
  usePrimaryAction(can('batch:run') && text && recent.data ? { label: t(unfinished ? 'restart' : 'start', text), run: () => ask({ ...required, resumeAt }) } : undefined)

  return (
    <Page title={title('batch')} code="NXBAT01" sub={t('sub')}>
      <Sheet>
        <Ready query={recent} permission="batch:read">
          {({ items }) => (
            <Ready query={day}>
              {(outlook) => (
                <>
                  <Section title={t('day')} note={words.date(outlook.businessDate)}>
                    <Cycle stops={cycleOf(outlook, items)} />
                  </Section>
                  <Section title={t(unfinished ? 'next.stopped' : 'next')} note={t('next.title', { kind: words.kind(outlook.requiredBatch.kind), date: words.date(outlook.requiredBatch.businessDate) })} flush>
                    {unfinished ? <StoppedRun runId={unfinished.runId} /> : <PlannedSteps {...outlook.requiredBatch} />}
                  </Section>
                  <Runs />
                </>
              )}
            </Ready>
          )}
        </Ready>
      </Sheet>
      {asked && <RunDialog {...asked} onClose={() => ask(undefined)} />}
    </Page>
  )
}
