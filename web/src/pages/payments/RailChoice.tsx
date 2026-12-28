import { useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { cx } from '@/ui/cx'
import { errorId } from '@/ui/Field'
import { StatusWord } from '@/ui/StatusWord'
import { BANK_RAILS, railFits, suggestedRail, type BankRail } from './rules'
import styles from './Payments.module.css'

const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

interface RailChoiceProps {
  id: string
  amount: Decimal | undefined
  /** What the person chose, or empty while the amount decides. */
  value: string
  onChange: (rail: BankRail | '') => void
  error?: string
  readOnly: boolean
}

/** The three ways to another bank with their price. The amount rules some of them out and suggests the cheapest of the rest. */
export function RailChoice({ id, amount, value, onChange, error, readOnly }: RailChoiceProps) {
  const t = useT(words)
  const suggested = suggestedRail(amount)
  const chosen = value || suggested
  return (
    <fieldset className={styles.rails} aria-describedby={error ? errorId(id) : undefined}>
      <legend className={styles.railsHead}>{t('rail')}</legend>
      {BANK_RAILS.map(({ rail, name, minAmount, maxAmount, fee }, index) => {
        const possible = amount === undefined || railFits(rail, amount)
        const checked = rail === chosen
        const range = rail === 'RTGS' ? t('rail.from', { min: rp(minAmount) }) : t('rail.upTo', { max: rp(maxAmount) })
        return (
          <label key={rail} className={cx(styles.rail, checked && styles.chosen, !possible && styles.impossible)}>
            <input
              type="radio"
              name={id}
              id={checked || (!chosen && index === 0) ? id : undefined}
              value={rail}
              checked={checked}
              disabled={(!possible && !checked) || (readOnly && !checked)}
              aria-invalid={(error !== undefined && checked) || undefined}
              // Choosing what is suggested anyway lets the amount decide again.
              onChange={() => !readOnly && onChange(rail === suggested ? '' : rail)}
            />
            <span className={styles.railName}>
              <strong>{name}</strong>
              {rail === suggested && <StatusWord code="ACTIVE" word={t('rail.suits')} />}
            </span>
            <span className={styles.railFee}>{t('rail.fee', { fee: rp(fee) })}</span>
            <span className={styles.railText}>
              {t(`rail.${rail}`)} {possible ? range : t('rail.notFor', { range })}
            </span>
          </label>
        )
      })}
      {error && (
        <p className={styles.railError} id={errorId(id)}>
          {error}
        </p>
      )}
    </fieldset>
  )
}
