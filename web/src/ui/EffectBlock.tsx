import type { ReactNode } from 'react'
import { cx } from './cx'
import styles from './EffectBlock.module.css'

/** One ruled part of the effect side of a form. The title is a heading, so the parts can be reached one by one. */
export function EffectBlock({ title, flush, children }: { title: string; flush?: boolean; children: ReactNode }) {
  return (
    <section className={cx(styles.block, flush && styles.flush)} aria-label={title}>
      <h2 className={styles.title}>{title}</h2>
      {children}
    </section>
  )
}

/** The last line under an effect: when it applies and who decides. `waits` marks a request that needs a second person. */
export const EffectNote = ({ waits, children }: { waits?: boolean; children: ReactNode }) => <p className={cx(styles.note, waits && styles.waits)}>{children}</p>
