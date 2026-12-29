import { Fragment, type ReactNode } from 'react'
import type { LedgerScope } from '@/data/books'
import type { Schemas } from '@/data/contract'
import { formatMoney, type Decimal } from '@/lib/money'
import { useSession } from '@/data/session'
import { GlCell } from '@/pages/ledger/GlCell'
import styles from './Reports.module.css'

export interface AccountGroup {
  title: string
  rows: readonly Schemas['ReportRow'][]
  /** A line that is no GL account, such as the result of the period. */
  extra?: { label: ReactNode; value: Decimal }
  total?: { label: string; value: Decimal }
}

interface AccountProps {
  caption: string
  heading: string
  currency: string
  groups: readonly AccountGroup[]
  total: { label: string; value: Decimal }
  /** Where the lines behind a figure are. */
  scope: LedgerScope
}

/** One side of a statement: groups of accounts, their totals, and the double rule under the last figure. */
export function Account({ caption, heading, currency, groups, total, scope }: AccountProps) {
  const { can } = useSession()
  const money = (value: Decimal) => formatMoney(value, currency)
  return (
    <table className={styles.account}>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{heading}</th>
          <th scope="col">{currency}</th>
        </tr>
      </thead>
      <tbody>
        {groups.map(({ title, rows, extra, total: sum }) => (
          <Fragment key={title}>
            {groups.length > 1 && (rows.length > 0 || extra) && (
              <tr className={styles.groupHead}>
                <th scope="rowgroup" colSpan={2}>
                  {title}
                </th>
              </tr>
            )}
            {rows.map(({ gl, amount }) => (
              <tr key={gl}>
                <th scope="row">
                  <GlCell gl={gl} scope={can('gl:read') ? { ...scope, currency } : undefined} />
                </th>
                <td>{money(amount)}</td>
              </tr>
            ))}
            {extra && (
              <tr>
                <th scope="row">{extra.label}</th>
                <td>{money(extra.value)}</td>
              </tr>
            )}
            {sum && (
              <tr className={styles.groupTotal}>
                <th scope="row">{sum.label}</th>
                <td>{money(sum.value)}</td>
              </tr>
            )}
          </Fragment>
        ))}
        <tr className={styles.filler} aria-hidden="true">
          <td colSpan={2} />
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{total.label}</th>
          <td>{money(total.value)}</td>
        </tr>
      </tfoot>
    </table>
  )
}
