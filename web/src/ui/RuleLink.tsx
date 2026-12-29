import { ruleOf, type RuleSign } from '@/data/rules'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { href } from '@/lib/router'

/** Leads from a journal, a message, a check or a flag to the rule behind it. Shows nothing when no rule is its home. A long id may break after a hyphen. */
export function RuleLink({ rule, ...sign }: RuleSign & { rule?: string }) {
  const t = useT(common)
  const id = rule ?? ruleOf(sign)
  return id === undefined ? null : (
    <a href={href(`/rules/${id}`)}>
      {t('rule.link', { rule: id })}
    </a>
  )
}
