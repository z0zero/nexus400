import type { ReactNode } from 'react'
import { cx } from '../cx'
import styles from './Posting.module.css'
import type { Policy } from './usePolicy'

/** One ruled part of what a command will do. The title is a heading, so the parts can be reached one by one. */
export function EffectBlock({ title, flush, children }: { title?: string; flush?: boolean; children: ReactNode }) {
  return (
    <section className={cx(styles.block, flush && styles.flush)} aria-label={title}>
      {title && <h2 className={styles.title}>{title}</h2>}
      {children}
    </section>
  )
}

/** The last line before the button: what else to know, and who has to agree before this takes effect. */
export const PolicyNote = ({ policy, note }: { policy: Policy; note?: ReactNode }) => (
  <div className={styles.note}>
    {note && <p>{note}</p>}
    <p className={cx((policy.needsApproval || policy.blocked) && styles.waits)}>{policy.text}</p>
  </div>
)
