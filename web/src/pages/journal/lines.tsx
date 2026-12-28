import txnCodes from '@contracts/catalog/txn-codes.json'
import type { Journal, JournalLine } from '@/data/contract'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import { AccountName } from '@/ui/AccountName'
import { Entries, type EntryLine } from '@/ui/Entries'

/** Journal lines in display form. Account lines show the customer, other lines the GL account and its branch. */
export function useEntryLines(): (lines: readonly JournalLine[]) => EntryLine[] {
  const name = useNames()
  return (lines) =>
    lines.map(({ lineNo, accountNo, gl, branch, drCr, amount }) => ({
      id: String(lineNo),
      name: accountNo ? <AccountName accountNo={accountNo} fallback={name('gl', gl)} /> : name('gl', gl),
      detail: accountNo ? formatAccountNo(accountNo) : `GL ${gl}, ${name('branch', branch)}`,
      drCr,
      amount,
    }))
}

const DEFAULT_REMARK = new Map(txnCodes.txnCodes.map(({ code, name }) => [code, name]))

/** The description, unless it only repeats what the row already says: its type, or the journal it reverses. */
export function remarkOf({ txnCode, narrative, reversalOf }: Pick<Journal, 'txnCode' | 'narrative' | 'reversalOf'>): string {
  if (narrative === null || narrative === DEFAULT_REMARK.get(txnCode)) return ''
  return reversalOf ? narrative.replace(`Reversal of ${reversalOf}: `, '') : narrative
}

/** Debit and credit exchanged: what a reversal of these lines would post. */
export const contra = (lines: readonly JournalLine[]): JournalLine[] => lines.map((line) => ({ ...line, drCr: line.drCr === 'D' ? 'C' : 'D' }))

/** A foreign exchange deal balances in each currency on its own, so every currency gets its own table. */
export function JournalEntries({ title, lines }: { title: string; lines: readonly JournalLine[] }) {
  const toLines = useEntryLines()
  const currencies = [...new Set(lines.map(({ currency }) => currency))]
  return currencies.map((currency) => <Entries key={currency} title={title} currency={currency} lines={toLines(lines.filter((line) => line.currency === currency))} />)
}
