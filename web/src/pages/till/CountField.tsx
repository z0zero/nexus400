import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import type { Decimal } from '@/lib/money'
import { cx } from '@/ui/cx'
import { DenominationCount, type Pieces } from '@/ui/DenominationCount'
import { errorId } from '@/ui/Field'
import styles from './Till.module.css'

interface CountFieldProps {
  id: string
  label: string
  pieces: Pieces
  onChange: (pieces: Pieces) => void
  readOnly: boolean
  error: string | undefined
  expected?: Decimal
  /** The count is all there is on the form, so it starts at its top edge. */
  alone?: boolean
  /** A button that fills in the count, or the amount from it. */
  help?: ReactNode
  twin?: number
  onFocus?: (note: number) => void
}

/** The cash that was counted, note by note, with the problem of the count as a whole below it. */
export function CountField({ id, label, error, alone, help, ...count }: CountFieldProps) {
  const word = useT(common)
  return (
    <fieldset className={cx(styles.count, alone && styles.countOnly)}>
      <legend className={styles.countHead}>{label}</legend>
      {help}
      <DenominationCount id={id} invalid={error !== undefined} {...count} />
      {error && (
        <p className={styles.countError} id={errorId(id)}>
          <span className="visually-hidden">{word('errorPrefix')}: </span>
          {error}
        </p>
      )}
    </fieldset>
  )
}
