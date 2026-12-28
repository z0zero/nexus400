import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { formatMoney, fromMinor, toMinor, type Decimal } from '@/lib/money'
import { cx } from './cx'
import styles from './Entries.module.css'

export interface EntryLine {
  id: string
  name: ReactNode
  /** Account number, GL code or branch, shown under the name. */
  detail?: string
  drCr: 'D' | 'C'
  amount: Decimal
}

export function totalsOf(lines: readonly Pick<EntryLine, 'drCr' | 'amount'>[]): { debit: Decimal; credit: Decimal; difference: Decimal } {
  const sum = (side: 'D' | 'C') => lines.filter(({ drCr }) => drCr === side).reduce((total, { amount }) => total + toMinor(amount), 0n)
  const debit = sum('D')
  const credit = sum('C')
  return { debit: fromMinor(debit), credit: fromMinor(credit), difference: fromMinor(debit - credit) }
}

interface EntriesProps {
  title: string
  currency: string
  lines: readonly EntryLine[]
  /** Text in place of the lines while the form is not complete. */
  waiting?: string
}

/** Characters of a total, such as 100.000.000, up to which three columns fit a phone. */
const LONG = 11

/** Paired debit and credit lines with their difference. The same table serves preview, review, receipt and inspector. */
export function Entries({ title, currency, lines, waiting }: EntriesProps) {
  const t = useT(common)
  const { debit, credit, difference } = totalsOf(lines)
  const long = formatMoney(debit, currency).length > LONG || formatMoney(credit, currency).length > LONG
  return (
    <table className={cx(styles.entries, long && styles.long)}>
      <caption className="visually-hidden">{`${title}, ${currency}`}</caption>
      <thead>
        <tr>
          <th scope="col">{title}</th>
          <th scope="col" className={cx(styles.end, styles.side)}>
            {t('debit')}, {currency}
          </th>
          <th scope="col" className={cx(styles.end, styles.side)}>
            {t('credit')}, {currency}
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map(({ id, name, detail, drCr, amount }) => (
          <tr key={id}>
            <th scope="row">
              {name}
              {detail && <span className={cx('mono', styles.detail, detail.includes(' ') && styles.words)}>{detail}</span>}
            </th>
            <td className={styles.end}>{drCr === 'D' && formatMoney(amount, currency)}</td>
            <td className={styles.end}>{drCr === 'C' && formatMoney(amount, currency)}</td>
          </tr>
        ))}
        {lines.length === 0 && (
          <tr>
            <td colSpan={3} className={styles.waiting}>
              {waiting}
            </td>
          </tr>
        )}
      </tbody>
      {lines.length > 0 && (
        <tfoot>
          <tr>
            <th scope="row">{t('total')}</th>
            <td className={styles.end}>{formatMoney(debit, currency)}</td>
            <td className={styles.end}>{formatMoney(credit, currency)}</td>
          </tr>
          <tr className={styles.difference}>
            <th scope="row">{t('difference')}</th>
            <td colSpan={2} className={styles.end}>
              {formatMoney(difference, currency)}
            </td>
          </tr>
        </tfoot>
      )}
    </table>
  )
}
