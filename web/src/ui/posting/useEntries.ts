import { useCallback } from 'react'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import type { EntryLine } from '../Entries'
import type { PostingLine } from './lines'

/** Lines of a preview in the same words as the posted journal. */
export function useEntries(): (lines: readonly PostingLine[]) => readonly EntryLine[] {
  const name = useNames()
  return useCallback(
    (lines) =>
      lines.map(({ account, branch, gl, drCr, amount }, index) => ({
        id: `${index}-${gl}-${branch}-${drCr}`,
        name: account?.customerName ?? name('gl', gl),
        detail: account ? formatAccountNo(account.accountNo) : `GL ${gl}, ${name('branch', branch)}`,
        drCr,
        amount,
      })),
    [name],
  )
}
