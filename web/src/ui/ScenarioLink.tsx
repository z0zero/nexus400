import { href } from '@/lib/router'
import { cx } from './cx'
import styles from './RuleLink.module.css'

/** Leads from the number of a shared scenario to its steps, its expected document and what each engine gave. */
export function ScenarioLink({ scenario }: { scenario: string }) {
  return (
    <a className={cx('mono', styles.link)} href={href(`/parity/${scenario}`)}>
      {scenario}
    </a>
  )
}
