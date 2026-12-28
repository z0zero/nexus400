import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { formatMoney, percentOf, shareOf, add, type Decimal } from '@/lib/money'
import { ChartFigure } from './DataTable'
import styles from './chart.module.css'

export interface Share {
  id: string
  label: string
  value: Decimal
  colour: string
}

/** One whole in parts. The figures are printed below, so the bar never has to be decoded by colour. */
export function StackedBar({ label, currency, parts }: { label: string; currency: string; parts: readonly Share[] }) {
  const t = useT(common)
  const total = add(...parts.map(({ value }) => value))
  const visible = parts.filter(({ value }) => percentOf(value, total) > 0 || Number(value) > 0)
  return (
    <ChartFigure label={label}>
      <div className={styles.bar} aria-hidden="true">
        {visible.map(({ id, label: name, value, colour }) => (
          <span key={id} className={styles.part} style={{ flexGrow: Math.max(percentOf(value, total), 1), background: colour }} title={`${name}: ${formatMoney(value, currency)} ${currency}, ${shareOf(value, total)}`} />
        ))}
      </div>
      <ul className={styles.legend} aria-label={`${label}, ${t('share')}`}>
        {visible.map(({ id, label: name, value, colour }) => (
          <li key={id}>
            <span className={styles.swatch} style={{ background: colour }} aria-hidden="true" />
            <span>
              {name} <strong>{formatMoney(value, currency)}</strong> <span className={styles.share}>{shareOf(value, total)}</span>
            </span>
          </li>
        ))}
      </ul>
    </ChartFigure>
  )
}
