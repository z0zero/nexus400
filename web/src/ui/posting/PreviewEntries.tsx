import { useCallback } from 'react'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import { Entries, type EntryLine } from '../Entries'
import type { PostingLine } from './lines'

/** Lines before they are posted, in the same words as the posted journal. */
export function useEntries(): (lines: readonly PostingLine[]) => readonly EntryLine[] {
  const t = useT(posting)
  const name = useNames()
  return useCallback(
    (lines) =>
      lines.map(({ account, opens, branch, gl, drCr, amount }, index) => ({
        id: `${index}-${gl}-${branch}-${drCr}`,
        name: account?.customerName ?? name('gl', gl),
        detail: account ? formatAccountNo(account.accountNo) : opens ? t('entries.opens', { branch: name('branch', branch) }) : `GL ${gl}, ${name('branch', branch)}`,
        drCr,
        amount,
      })),
    [name, t],
  )
}

interface PreviewEntriesProps {
  title: string
  lines: readonly PostingLine[]
  /** Text in place of the lines while the form is not complete, and the currency it will post in. */
  waiting?: string
  currency?: string
}

/** What a command will post. Every currency balances on its own, so each one gets its own table. */
export function PreviewEntries({ title, lines, waiting, currency = 'IDR' }: PreviewEntriesProps) {
  const toEntries = useEntries()
  const currencies = lines.length > 0 ? [...new Set(lines.map((line) => line.currency))] : [currency]
  return currencies.map((code) => <Entries key={code} title={title} currency={code} lines={toEntries(lines.filter((line) => line.currency === code))} waiting={waiting} />)
}
