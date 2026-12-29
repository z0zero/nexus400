import type { ReactNode } from 'react'
import styles from './Choice.module.css'
import { cx } from './cx'
import { errorId } from './Field'

export interface Option<Value extends string> {
  value: Value
  label: string
  /** A word beside the name, for example that this one is suggested. */
  mark?: ReactNode
  /** Stands at the end of the first line, for example a fee. */
  price?: ReactNode
  /** What follows from this answer. */
  detail?: ReactNode
  /** Its detail says why it cannot be chosen now. */
  impossible?: boolean
}

interface ChoiceProps<Value extends string> {
  /** The answer that takes the focus has this id, as a field would. */
  id: string
  label: string
  options: readonly Option<Value>[]
  /** Empty until something was chosen. */
  value: Value | ''
  onChange: (value: Value) => void
  readOnly?: boolean
  error?: string
}

/** One of a few answers whose consequences differ, so every consequence is printed under its answer. */
export function Choice<Value extends string>({ id, label, options, value, onChange, readOnly, error }: ChoiceProps<Value>) {
  const first = options.find((option) => option.value === value) ?? options.find(({ impossible }) => !impossible)
  return (
    <fieldset className={styles.choice} aria-describedby={error ? errorId(id) : undefined}>
      <legend className={styles.legend}>{label}</legend>
      {options.map((option) => {
        const checked = option.value === value
        const own = `${id}-${option.value}`
        return (
          <label key={option.value} className={cx(styles.option, readOnly && styles.fixed, option.impossible && styles.impossible)}>
            <input
              type="radio"
              id={option === first ? id : own}
              name={id}
              value={option.value}
              checked={checked}
              // The chosen answer stays readable for a screen reader while the others cannot be taken.
              disabled={!checked && (readOnly || option.impossible)}
              aria-invalid={error !== undefined || undefined}
              aria-labelledby={`${own}-name`}
              aria-describedby={option.detail ? `${own}-detail` : undefined}
              onChange={() => !readOnly && onChange(option.value)}
            />
            <span className={styles.head}>
              <span className={styles.name} id={`${own}-name`}>
                {option.label}
              </span>
              {option.mark}
            </span>
            {option.price && <span className={styles.price}>{option.price}</span>}
            {option.detail && (
              <span className={styles.detail} id={`${own}-detail`}>
                {option.detail}
              </span>
            )}
          </label>
        )
      })}
      {error && (
        <p id={errorId(id)} className={styles.error}>
          {error}
        </p>
      )}
    </fieldset>
  )
}
