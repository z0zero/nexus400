import type { IntentPhase } from '@/data/intent'
import type { IntentControls } from '@/data/useIntent'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { Button } from './Button'
import { ConflictState, FailedState, OfflineState, OutcomeUnknownState } from './States'

interface IntentOutcomeProps {
  intent: IntentControls
  /** Runs after check or retry brought an answer, with the same handling as the first send. */
  onSettled: (phase: IntentPhase) => void
  /** Replaces the retry advice of a refusal, for example 'Change the transfer, then review it again'. */
  refused?: string
}

/** The one place that turns the outcome of a command into words and actions. Every retry keeps the request key. */
export function IntentOutcome({ intent, onSettled, refused }: IntentOutcomeProps) {
  const t = useT(common)
  const { phase, requestKey } = intent
  const retry = async () => onSettled(await intent.retry())
  const check = async () => onSettled(await intent.check())
  switch (phase.at) {
    case 'UNKNOWN':
      return <OutcomeUnknownState requestKey={requestKey} checked={phase.checked} unreachable={phase.unreachable} refusal={phase.refusal} onCheck={() => void check()} onRetry={() => void retry()} />
    case 'OFFLINE':
      return <OfflineState onRetry={() => void retry()} />
    case 'CONFLICT':
      return <ConflictState actions={<Button onClick={intent.restart}>{t('conflict.restart')}</Button>} />
    case 'REJECTED':
      return <FailedState symbol={phase.error.symbol} detail={refused ?? t('refused.body')} takeFocus />
    case 'FAILED':
      return <FailedState symbol={phase.error.symbol} detail={t('refused.retry')} takeFocus actions={<Button onClick={() => void retry()}>{t('unknown.retry')}</Button>} />
    default:
      return null
  }
}
