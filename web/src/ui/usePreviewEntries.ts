import type { Account } from '@/data/contract'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import type { Decimal } from '@/lib/money'
import type { EntryLine } from './Entries'

/** A journal line that does not exist yet. */
export interface PreviewLine {
  gl: string
  /** Branch where the line posts. An account line posts at the branch of the account. */
  branch: string
  drCr: 'D' | 'C'
  amount: Decimal
  account?: Pick<Account, 'accountNo' | 'customerName'>
  /** Name and detail of an account that gets its number when the command posts. */
  future?: { name: string; detail: string }
}

/** Shows calculated lines in the words of a posted journal, so that preview and evidence can be compared by eye. */
export function usePreviewEntries(): (lines: readonly PreviewLine[]) => EntryLine[] {
  const name = useNames()
  return (lines) =>
    lines.map(({ gl, branch, drCr, amount, account, future }, index) => ({
      id: `${index}-${gl}-${drCr}`,
      name: future?.name ?? account?.customerName ?? name('gl', gl),
      detail: future?.detail ?? (account ? formatAccountNo(account.accountNo) : `GL ${gl}, ${name('branch', branch)}`),
      drCr,
      amount,
    }))
}
