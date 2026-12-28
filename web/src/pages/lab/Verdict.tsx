import { useT } from '@/i18n/core'
import { lab } from '@/i18n/lab.id'
import { StatusWord } from '@/ui/StatusWord'
import type { ExperimentId } from './experiments'
import { useResults } from './results'

/** Whether the rule survived, or that nobody tried yet. */
export function Verdict({ id }: { id: ExperimentId }) {
  const t = useT(lab)
  const result = useResults()[id]
  if (!result) return <StatusWord code="INACTIVE" word={t('verdict.none')} />
  if (result === 'ERROR') return <StatusWord code="UNKNOWN" word={t('verdict.error')} />
  return <StatusWord code={result.held ? 'PASS' : 'FAILED'} word={t(result.held ? 'verdict.held' : 'verdict.broken')} />
}
