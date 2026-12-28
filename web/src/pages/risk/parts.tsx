import { useT } from '@/i18n/core'
import { risk } from '@/i18n/risk.id'
import { Money } from '@/ui/Money'
import { StatusWord } from '@/ui/StatusWord'
import { countsJournals, type RiskFlag, type RuleCode } from './evidence'

const LOOK = { OPEN: 'PENDING', CLEARED: 'RESOLVED', ESCALATED: 'OPEN' } as const satisfies Record<RiskFlag['status'], string>

export function FlagStatus({ status }: { status: RiskFlag['status'] }) {
  const t = useT(risk)
  return <StatusWord code={LOOK[status]} word={t(`status.${status}`)} />
}

/** A limit is rupiah, except for the rule that counts debits. Empty while it is still being read. */
export function Limit({ rule, value }: { rule: RuleCode; value: string | undefined }) {
  const t = useT(risk)
  if (value === undefined) return null
  return countsJournals(rule) ? <span className="nowrap">{t('rules.count', { count: value })}</span> : <Money value={value} currency="IDR" symbol />
}
