import { useEffect, useRef, type ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { cx } from './cx'
import { ErrorSummary } from './ErrorSummary'
import { FormGrid } from './Field'
import { Sheet } from './Sheet'
import styles from './FormSheet.module.css'

interface FormSheetProps {
  /** Id of the form. The primary action in the key bar submits it. */
  id: string
  onSubmit: () => void
  /** Problems with the id of their control. The summary takes focus when there are several. */
  problems: readonly { field: string; text: string }[]
  attempt: number
  fields: ReactNode
  /** Lines of a voucher below the fields. They need the full width, so the effect moves below them. */
  lines?: ReactNode
  /** What the entries on the left mean: figures, entries, approval. */
  effect: ReactNode
  /** Sections below, across the whole sheet. */
  children?: ReactNode
}

/** A form with its effect beside it. Below 1000 pixels, or with lines, the effect follows the fields. */
export function FormSheet({ id, onSubmit, problems, attempt, fields, lines, effect, children }: FormSheetProps) {
  const t = useT(common)
  // One problem: straight to its field. Several: the summary takes the focus.
  const handled = useRef(attempt)
  useEffect(() => {
    if (handled.current === attempt) return
    handled.current = attempt
    if (problems.length === 1) document.getElementById(problems[0]!.field)?.focus()
  })
  return (
    <Sheet>
      <div className={cx(styles.desk, lines !== undefined && styles.voucher)}>
        <form
          id={id}
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <ErrorSummary attempt={attempt} errors={problems} />
          <FormGrid>{fields}</FormGrid>
          {lines}
          {/* The visible button sits in the key bar. This one keeps Enter working where that bar is hidden. */}
          <button type="submit" className="visually-hidden" tabIndex={-1} aria-hidden="true">
            {t('key.enter')}
          </button>
        </form>
        <div className={styles.effect}>{effect}</div>
      </div>
      {children}
    </Sheet>
  )
}

/** Padded part of the effect column, for figures above the entries. */
export const EffectFacts = ({ children }: { children: ReactNode }) => <div className={styles.facts}>{children}</div>

/** Says that sending creates an approval request, or another condition a person must know before the review. */
export const EffectNote = ({ children }: { children: ReactNode }) => <p className={styles.note}>{children}</p>
