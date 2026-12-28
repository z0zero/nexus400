import type { ReactNode } from 'react'
import styles from './Choice.module.css'

interface ChoiceProps<Value extends string> {
  /** Name of the group and start of the ids of its options. */
  id: string
  label: string
  options: readonly { value: Value; label: string; detail?: ReactNode }[]
  value: Value
  onChange: (value: Value) => void
  readOnly?: boolean
  error?: string
}

/** One of a few answers whose consequences differ, so every consequence is printed under its answer. */
export function Choice<Value extends string>({ id, label, options, value, onChange, readOnly, error }: ChoiceProps<Value>) {
  return (
    <fieldset className={styles.choice} disabled={readOnly} aria-describedby={error ? `${id}-error` : undefined}>
      <legend className={styles.legend}>{label}</legend>
      {options.map((option) => (
        <label key={option.value} className={styles.option}>
          <input
            type="radio"
            id={`${id}-${option.value}`}
            name={id}
            value={option.value}
            checked={option.value === value}
            aria-labelledby={`${id}-${option.value}-name`}
            aria-describedby={option.detail ? `${id}-${option.value}-detail` : undefined}
            onChange={() => onChange(option.value)}
          />
          <span className={styles.text}>
            <span className={styles.name} id={`${id}-${option.value}-name`}>
              {option.label}
            </span>
            {option.detail && (
              <span className={styles.detail} id={`${id}-${option.value}-detail`}>
                {option.detail}
              </span>
            )}
          </span>
        </label>
      ))}
      {error && (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}
