import { useEffect, useRef } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import styles from './ErrorSummary.module.css'

export interface FieldError {
  /** Id of the control to focus. */
  field: string
  text: string
}

/**
 * Shown for two or more errors and takes focus. A single error focuses its field instead,
 * which suits a teller who repeats the same short form all day.
 */
export function ErrorSummary({ errors, attempt }: { errors: readonly FieldError[]; attempt: number }) {
  const t = useT(common)
  const box = useRef<HTMLDivElement>(null)
  const count = errors.length
  useEffect(() => {
    if (count > 1) box.current?.focus()
  }, [attempt, count])
  if (count < 2) return null
  return (
    <div ref={box} className={styles.summary} tabIndex={-1} role="alert" aria-labelledby="error-summary-title">
      <h2 id="error-summary-title">{t('problem.title')}</h2>
      <ul>
        {errors.map(({ field, text }) => (
          <li key={field}>
            <a
              href={`#${field}`}
              onClick={(event) => {
                event.preventDefault() // the hash belongs to the router
                document.getElementById(field)?.focus()
              }}
            >
              {text}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
