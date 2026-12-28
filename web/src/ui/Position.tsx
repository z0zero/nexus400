import { formatMoney, type Decimal } from '@/lib/money'
import { NARROW, useMedia } from '@/lib/useMedia'
import { cx } from './cx'
import styles from './Position.module.css'

interface PositionProps {
  currency: string
  terms: readonly { label: string; value: Decimal; sign?: '+' | '\u2212' }[]
  total: { label: string; value: Decimal }
  /** One line per term, for a place that is narrow on every screen. */
  stacked?: boolean
}

/** A statement that adds up in front of the reader, instead of unrelated key figures. */
export function Position({ currency, terms, total, stacked }: PositionProps) {
  const narrow = useMedia(NARROW)
  return (
    <dl className={cx(styles.equation, (stacked || narrow) && styles.stacked)}>
      {terms.map(({ label, value, sign }) => (
        <div key={label} className={styles.term} data-sign={sign}>
          <dt className={styles.label}>{label}</dt>
          <dd className={styles.figure}>{formatMoney(value, currency)}</dd>
        </div>
      ))}
      <div className={cx(styles.term, styles.total)} data-sign="=">
        <dt className={styles.label}>
          {total.label}, {currency}
        </dt>
        <dd className={styles.figure}>{formatMoney(total.value, currency)}</dd>
      </div>
    </dl>
  )
}
