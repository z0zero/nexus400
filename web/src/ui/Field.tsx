import type { ComponentProps, ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { cx } from './cx'
import styles from './Field.module.css'

export const FormGrid = ({ children }: { children: ReactNode }) => <div className={styles.form}>{children}</div>

interface FieldRowProps {
  /** Id of the control. Hint and error ids are derived from it. */
  id: string
  label: string
  hint?: ReactNode
  error?: string
  optional?: boolean
  children: ReactNode
}

export const hintId = (id: string) => `${id}-hint`
export const errorId = (id: string) => `${id}-error`

/** Label on the left like a slip, control and its live hint on the right. The error repeats the text of the summary. */
export function FieldRow({ id, label, hint, error, optional, children }: FieldRowProps) {
  const t = useT(common)
  return (
    <div className={styles.row}>
      <label className={styles.label} htmlFor={id}>
        {label} {optional && <span className={styles.optional}>({t('optional')})</span>}
      </label>
      <div className={styles.cell}>
        {children}
        {error && (
          <p className={styles.error} id={errorId(id)}>
            <span className="visually-hidden">{t('errorPrefix')}: </span>
            {error}
          </p>
        )}
        {hint !== undefined && (
          <p className={styles.hint} id={hintId(id)}>
            {hint}
          </p>
        )}
      </div>
    </div>
  )
}

export interface ControlProps {
  id: string
  invalid?: boolean
  hinted?: boolean
  /** The matching field in the other interface has focus. */
  twin?: boolean
}

export function describedBy({ id, invalid, hinted }: ControlProps): string | undefined {
  return [invalid && errorId(id), hinted && hintId(id)].filter(Boolean).join(' ') || undefined
}

type TextInputProps = Omit<ComponentProps<'input'>, 'id'> & ControlProps & { mono?: boolean; numeric?: boolean }

export function TextInput({ invalid, hinted, twin, mono, numeric, className, ...rest }: TextInputProps) {
  return (
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      className={cx(styles.input, mono && styles.mono, numeric && styles.end, twin && styles.twin, className)}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy({ id: rest.id, invalid, hinted })}
      {...rest}
    />
  )
}

type SelectProps = Omit<ComponentProps<'select'>, 'id'> & ControlProps

export function Select({ invalid, hinted, twin, className, ...rest }: SelectProps) {
  return <select className={cx(styles.input, twin && styles.twin, className)} aria-invalid={invalid || undefined} aria-describedby={describedBy({ id: rest.id, invalid, hinted })} {...rest} />
}
