import products from '@contracts/catalog/products.json'
import { nextBusinessDay } from '@/data/calendar'
import { batch } from '@/i18n/batch.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatDate } from '@/lib/format'
import type { BatchKind, StepName } from './cycle'

/** The idle rule is the same for every product that has one. */
const { inactiveAfterDays, dormantAfterDays } = products.products.find((product) => 'dormantAfterDays' in product) as { inactiveAfterDays: number; dormantAfterDays: number }

/** Names, effects and results of steps. End of day has its own first step, because it closes the bank for posting. */
export function useBatchWords() {
  const t = useT(batch)
  const name = useNames()
  const language = useLanguage()
  const date = (value: string) => formatDate(value, language)
  const kindOf = (kind: BatchKind) => name('batch', kind)
  return {
    date,
    kind: kindOf,
    /** The name inside a sentence or behind a verb. */
    kindInText: (kind: BatchKind) => kindOf(kind).replace(/^./, (letter) => letter.toLowerCase()),
    step: (step: StepName) => t(`step.${step}`),
    effect: (kind: BatchKind, step: StepName, businessDate: string) =>
      t(step === 'PRECHECK' && kind === 'EOD' ? 'effect.PRECHECK.EOD' : `effect.${step}`, {
        date: date(businessDate),
        next: date(nextBusinessDay(businessDate)),
        inactive: inactiveAfterDays,
        dormant: dormantAfterDays,
      }),
    result: (kind: BatchKind, step: StepName, count: number) => {
      if (step === 'PRECHECK') return t(kind === 'EOD' ? 'result.PRECHECK.EOD' : 'result.PRECHECK')
      return count === 0 ? t('result.none') : t(`result.${step}`, { count })
    },
  }
}
