import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { cx } from './cx'
import styles from './ServiceForm.module.css'

interface FormSheetProps {
  /** Id of the form, which the primary action of the page submits. */
  id: string
  onSubmit: () => void
  /** Outcome of the last attempt, above both halves. */
  outcome?: ReactNode
  /** What the entries on the left will cause. */
  effect: ReactNode
  children: ReactNode
}

/** A slip: entries on the left, their effect on the right while they are typed. */
export function FormSheet({ id, onSubmit, outcome, effect, children }: FormSheetProps) {
  const word = useT(common)
  return (
    <div className={styles.sheet}>
      {outcome}
      <div className={styles.halves}>
        <form
          id={id}
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          {children}
          {/* The visible button sits in the key bar. This one keeps Enter working where that bar is hidden. */}
          <button type="submit" className="visually-hidden" tabIndex={-1} aria-hidden="true">
            {word('key.enter')}
          </button>
        </form>
        <div className={styles.effect}>{effect}</div>
      </div>
    </div>
  )
}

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
