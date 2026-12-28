import type { DataOf, Schemas } from '@/data/contract'
import { batch } from '@/i18n/batch.id'
import { useT } from '@/i18n/core'
import { formatDuration } from '@/lib/format'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { StatusWord } from '@/ui/StatusWord'
import { STEPS, type BatchKind, type StepName } from './cycle'
import { useBatchChecks } from './useBatchChecks'
import { useBatchWords } from './useBatchWords'

type Step = Schemas['BatchStep']
type Run = DataOf<'batch/runs/{runId}'>

/** What a run will do, before it runs. */
export function PlannedSteps({ kind, businessDate }: { kind: BatchKind; businessDate: string }) {
  const t = useT(batch)
  const words = useBatchWords()
  const compact = useMedia(COMPACT)
  const columns: readonly Column<StepName>[] = [
    { id: 'no', header: t('col.no'), slot: 'amount', width: '48px', cell: (step) => STEPS[kind].indexOf(step) + 1 },
    { id: 'step', header: t('col.step'), slot: 'primary', width: '24%', cell: (step) => <strong>{words.step(step)}</strong> },
    { id: 'effect', header: t('col.effect'), slot: 'meta', cell: (step) => words.effect(kind, step, businessDate) },
    ...(compact ? [] : [{ id: 'code', header: t('col.code'), cell: (step: StepName) => <span className="mono">{step}</span> }]),
  ]
  return <LedgerTable caption={t('steps')} columns={columns} rows={STEPS[kind]} rowKey={(step) => step} rowName={(step) => words.step(step)} />
}

/** What a run did, step by step. The step a restart begins with is marked. */
export function CompletedSteps({ run }: { run: Run }) {
  const { kind, steps } = run
  const t = useT(batch)
  const words = useBatchWords()
  const checks = useBatchChecks(run)
  const resultOf = ({ status, step, itemCount }: Step) => {
    if (status !== 'COMPLETED') return status === 'FAILED' ? t('result.failed') : ''
    if (step !== 'RECONCILE' || !checks) return words.result(kind, step, itemCount)
    const count = checks.filter(({ result }) => result === 'FAIL').length
    return count === 0 ? t('result.RECONCILE.PASS', { count: checks.length }) : t('result.RECONCILE.FAIL', { count, total: checks.length })
  }
  const statusOf = ({ status }: Step) => {
    if (status === 'PENDING') return <StatusWord code="DRAFT" word={t('status.PENDING')} />
    if (status === 'RUNNING') return <StatusWord code="POSTING" word={t('status.RUNNING')} />
    return <StatusWord code={status} word={status === 'FAILED' ? t('status.restart') : undefined} />
  }
  const compact = useMedia(COMPACT)
  const columns: readonly Column<Step>[] = [
    { id: 'no', header: t('col.no'), width: '48px', cell: ({ stepNo }) => stepNo },
    { id: 'step', header: t('col.step'), slot: 'primary', cell: ({ step }) => <strong>{words.step(step)}</strong> },
    ...(compact ? [] : [{ id: 'code', header: t('col.code'), cell: ({ step }: Step) => <span className="mono">{step}</span> }]),
    { id: 'result', header: t('col.result'), slot: 'meta', cell: resultOf },
    { id: 'journals', header: t('col.journals'), align: 'end', cell: ({ status, journalCount }) => status === 'COMPLETED' && journalCount },
    ...(compact ? [] : [{ id: 'attempts', header: t('col.attempts'), align: 'end', cell: ({ attemptCount }: Step) => attemptCount || '' } as const]),
    { id: 'duration', header: t('col.duration'), align: 'end', slot: 'metaEnd', cell: ({ durationMs }) => durationMs !== null && formatDuration(durationMs) },
    { id: 'status', header: t('col.status'), slot: 'status', cell: statusOf },
  ]
  return <LedgerTable caption={t('steps')} columns={columns} rows={steps} rowKey={({ step }) => step} rowName={({ step }) => words.step(step)} currentKey={steps.find(({ status }) => status === 'FAILED')?.step} />
}
