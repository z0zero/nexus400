import type { ReactNode } from 'react'
import { formatMoney, type Decimal } from '@/lib/money'
import styles from './Statement.module.css'

export interface StatementRow {
  id: string
  label: ReactNode
  /** How the amount comes about, in one line under the label. */
  detail?: ReactNode
  value: Decimal
}

interface StatementProps {
  caption: string
  header: string
  currency: string
  rows: readonly StatementRow[]
  total: { label: string; value: Decimal }
}

/** Amounts that add up in front of the reader, each with its reason, and a ruled total. */
export function Statement({ caption, header, currency, rows, total }: StatementProps) {
  return (
    <table className={styles.statement}>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{caption}</th>
          <th scope="col">{header}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ id, label, detail, value }) => (
          <tr key={id}>
            <th scope="row">
              <span className={styles.part}>
                <span>{label}</span>
                {detail && <span className={styles.detail}>{detail}</span>}
              </span>
            </th>
            <td>{formatMoney(value, currency)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{total.label}</th>
          <td>{formatMoney(total.value, currency)}</td>
        </tr>
      </tfoot>
    </table>
  )
}
