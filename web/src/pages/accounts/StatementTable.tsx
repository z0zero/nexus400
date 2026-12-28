import { accounts } from '@/i18n/accounts.id'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import { formatDate } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { navigate } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { partOf, raises, type Statement } from './statement'
import styles from './Accounts.module.css'

type Line = Statement['lines'][number]

/** The bank writes the description of these itself, and it only repeats the type and the date of the row. */
const SELF_EVIDENT: ReadonlySet<string> = new Set(['OPN', 'TDM'])

/** Says in words what a line adds to its type: the part of a journal it is, or the description of the bank. */
export function useEntryRemark(statement: Statement | undefined): (line: Line) => string {
  const t = useT(accounts)
  const remark = useRemark()
  return (line) => {
    const part = statement && partOf(statement, line)
    if (part) return t(`entry.part.${part}`)
    return SELF_EVIDENT.has(line.txnCode) ? '' : remark(line)
  }
}

interface StatementTableProps {
  statement: Statement
  /** Closes the table with the sums of the period. */
  totals?: boolean
  /** Shows only this many entries, the latest first. */
  latest?: number
}

/** Lines of one account with the balance after each. */
export function StatementTable({ statement, totals, latest }: StatementTableProps) {
  const t = useT(accounts)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const remark = useEntryRemark(statement)
  const narrow = useMedia(NARROW)
  const { currency } = statement
  const date: Column<Line> = { id: 'date', header: t('entry.date'), slot: 'meta', cell: (row) => <span className="nowrap">{formatDate(row.businessDate, language)}</span> }
  const reference: Column<Line> = { id: 'reference', header: t('entry.reference'), slot: 'meta', cell: (row) => <Identifier value={row.reference} to={`/journal/${row.reference}`} /> }
  const type: Column<Line> = {
    id: 'type',
    header: t('entry.type'),
    slot: 'primary',
    cell: (row) => (
      <span className={styles.entry}>
        {name('txn', row.txnCode)}
        {remark(row) && <span className="help">{remark(row)}</span>}
      </span>
    ),
  }
  const side = (id: 'D' | 'C', header: string): Column<Line> => ({ id, header, align: 'end', cell: (row) => row.drCr === id && <Money value={row.amount} currency={currency} /> })
  // A receipt row has one amount, so its sign tells what it does to the balance below it.
  const signed: Column<Line> = { id: 'amount', header: t('entry.amount', { currency }), align: 'end', slot: 'amount', cell: (row) => <span className="nowrap">{`${raises(statement, row.drCr) ? '+' : '\u2212'}${formatMoney(row.amount, currency)}`}</span> }
  const balance: Column<Line> = {
    id: 'balance',
    header: `${t('entry.balance')}, ${currency}`,
    align: 'end',
    slot: 'metaEnd',
    cell: (row) => (narrow ? <span className="nowrap">{t('entry.balanceIs', { amount: formatMoney(row.balanceAfter, currency) })}</span> : <strong><Money value={row.balanceAfter} currency={currency} /></strong>),
  }
  const columns = narrow ? [date, reference, type, signed, balance] : [date, reference, type, side('D', `${word('debit')}, ${currency}`), side('C', `${word('credit')}, ${currency}`), balance]
  return (
    <LedgerTable
      caption={t('statement')}
      columns={columns}
      rows={latest === undefined ? statement.lines : statement.lines.slice(-latest).reverse()}
      rowKey={(row) => `${row.reference}-${row.lineNo}`}
      rowName={(row) => row.reference}
      onOpen={(row) => navigate(`/journal/${row.reference}`)}
      footer={
        totals && (
          <tr>
            <th scope="row" colSpan={3} className={styles.start}>
              {word('total')}
            </th>
            <td className={styles.end}>{formatMoney(statement.totals.debitAmount, currency)}</td>
            <td className={styles.end}>{formatMoney(statement.totals.creditAmount, currency)}</td>
            <td className={styles.end}>{formatMoney(statement.closing, currency)}</td>
          </tr>
        )
      }
    />
  )
}
