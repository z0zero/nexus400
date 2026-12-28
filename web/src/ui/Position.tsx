import { formatMoney, type Decimal } from '@/lib/money'
import { cx } from './cx'
import styles from './Position.module.css'

interface PositionProps {
  currency: string
  terms: readonly { label: string; value: Decimal; sign?: '+' | '\u2212' }[]
  total: { label: string; value: Decimal }
}

/** A statement that adds up in front of the reader, instead of unrelated key figures. */
export function Position({ currency, terms, total }: PositionProps) {
  return (
    <dl className={styles.equation}>
      {terms.map(({ label, value, sign }) => (
        <div key={label} style={{ display: 'contents' }}>
          {sign && (
            <span className={styles.sign} aria-hidden="true">
              {sign}
            </span>
          )}
          <div className={styles.term}>
            <dt className={styles.label}>{label}</dt>
            <dd className={styles.figure}>{formatMoney(value, currency)}</dd>
          </div>
        </div>
      ))}
      <span className={styles.sign} aria-hidden="true">
        =
      </span>
      <div className={cx(styles.term, styles.total)}>
        <dt className={styles.label}>
          {total.label}, {currency}
        </dt>
        <dd className={styles.figure}>{formatMoney(total.value, currency)}</dd>
      </div>
    </dl>
  )
}
