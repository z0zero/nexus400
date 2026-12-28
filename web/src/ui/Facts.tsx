import type { ReactNode } from 'react'
import { cx } from './cx'
import { wholeNumbers } from './wholeNumbers'
import styles from './Facts.module.css'

export interface Fact {
  label: string
  value: ReactNode
  wide?: boolean
}

/** Labelled facts. 'pairs' puts label and value on one line, as on a slip. */
export function Facts({ items, layout = 'grid' }: { items: readonly (Fact | false | undefined)[]; layout?: 'grid' | 'pairs' }) {
  return (
    <dl className={cx(styles.facts, layout === 'pairs' && styles.pairs)}>
      {items.map((item) =>
        item ? (
          <div key={item.label} className={cx(item.wide && styles.wide)} style={layout === 'pairs' ? { display: 'contents' } : undefined}>
            <dt>{item.label}</dt>
            <dd>{typeof item.value === 'string' ? wholeNumbers(item.value) : item.value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  )
}
