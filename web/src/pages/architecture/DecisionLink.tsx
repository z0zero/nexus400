import { architecture } from '@/i18n/architecture.id'
import { useT } from '@/i18n/core'
import { href } from '@/lib/router'
import { RuleLink } from '@/ui/RuleLink'
import styles from './Architecture.module.css'

export function DecisionLink({ number }: { number: string }) {
  const t = useT(architecture)
  return (
    <a className="nowrap" href={href(`/architecture/decisions/${number}`)}>
      {t('decision.link', { number })}
    </a>
  )
}

/** The decisions and rules behind a statement, on one line. */
export function Reasons({ decisions = [], rules = [] }: { decisions?: readonly string[]; rules?: readonly string[] }) {
  if (decisions.length + rules.length === 0) return null
  return (
    <p className={styles.reasons}>
      {decisions.map((number) => (
        <DecisionLink key={number} number={number} />
      ))}
      {rules.map((rule) => (
        <RuleLink key={rule} rule={rule} />
      ))}
    </p>
  )
}
