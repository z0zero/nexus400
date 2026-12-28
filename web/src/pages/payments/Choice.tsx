import { cx } from '@/ui/cx'
import { errorId } from '@/ui/Field'
import styles from './Payments.module.css'

interface ChoiceProps<Value extends string> {
  id: string
  title: string
  options: readonly { value: Value; label: string; text: string }[]
  value: Value | ''
  onChange: (value: Value) => void
  readOnly: boolean
  error?: string
}

/** A decision between a few answers, each with its consequence under it. */
export function Choice<Value extends string>({ id, title, options, value, onChange, readOnly, error }: ChoiceProps<Value>) {
  return (
    <fieldset className={styles.rails} aria-describedby={error ? errorId(id) : undefined}>
      <legend className={styles.railsHead}>{title}</legend>
      {options.map((option, index) => (
        <label key={option.value} className={cx(styles.rail, value === option.value && styles.chosen)}>
          <input
            type="radio"
            name={id}
            id={value === option.value || (!value && index === 0) ? id : undefined}
            value={option.value}
            checked={value === option.value}
            disabled={readOnly && value !== option.value}
            aria-invalid={error !== undefined || undefined}
            onChange={() => !readOnly && onChange(option.value)}
          />
          <span className={styles.railName}>
            <strong>{option.label}</strong>
          </span>
          <span className={styles.railText}>{option.text}</span>
        </label>
      ))}
      {error && (
        <p className={styles.railError} id={errorId(id)}>
          {error}
        </p>
      )}
    </fieldset>
  )
}
