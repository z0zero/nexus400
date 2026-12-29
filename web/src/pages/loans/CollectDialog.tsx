import { useEffect, useMemo, useState } from 'react'
import { useBank } from '@/data/context'
import type { Account } from '@/data/contract'
import { readFresh } from '@/data/query'
import { useT, useText, type TextRef } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { posting } from '@/i18n/posting.id'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import type { Decimal } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { FieldRow } from '@/ui/Field'
import { AlreadyAsked } from '@/ui/posting/AlreadyAsked'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import type { PostingLine } from '@/ui/posting/lines'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { openJournal, useDesk } from '@/ui/posting/useWork'
import { useAccount } from '@/ui/useAccountOptions'
import type { CollectingDesk } from './desk'
import { sourceProblem, type LoanDetail } from './rules'

const SOURCE = 'loan-source'

interface CollectDialogProps {
  operation: 'LOAN_REPAY' | 'LOAN_PAYOFF'
  desk: CollectingDesk
  loan: LoanDetail
  title: string
  submit: string
  amount: Decimal
  /** The journal for a paying account, after the rules of the contract. */
  linesFrom: (account: Account) => readonly PostingLine[]
  note?: string
  onClose: () => void
}

/** Repayment and payoff ask for one thing only: which account pays. The settlement account is the first choice. */
export function CollectDialog({ operation, desk, loan, title, submit, amount, linesFrom, note, onClose }: CollectDialogProps) {
  const t = useT(loans)
  const p = useT(posting)
  const text = useText()
  const { client } = useBank()
  const { draft, change, intent } = useDesk(desk)
  const [problem, setProblem] = useState<TextRef>()
  const { data: from } = useAccount(draft.from)
  const lines = useMemo(() => (from && from.currency === 'IDR' ? linesFrom(from) : []), [from, linesFrom])

  // The contract lets anyone pay, so the teller is told when it is somebody else.
  const other = from && from.cifNo !== loan.cifNo && t('source.other', { payer: from.customerName, borrower: loan.customerName })

  const untouched = draft.from === '' && !intent.locked
  useEffect(() => {
    if (untouched) change({ from: formatAccountNo(loan.settlementAccountNo) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the dialog opens; an emptied field stays empty
  }, [])

  const payload = async () => {
    const accountNo = digitsOnly(draft.from)
    const account = accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }).catch(() => from) : undefined
    const found = sourceProblem(draft.from, account, amount)
    setProblem(found)
    if (!found) return { loanAccountNo: loan.accountNo, fromAccountNo: accountNo }
    document.getElementById(SOURCE)?.focus()
    return undefined
  }

  return (
    <CommandDialog operation={operation} intent={intent} title={title} submit={submit} amount={amount} payload={payload} note={[other, note].filter(Boolean).join(' ')} onPosted={openJournal} onClose={onClose} effect={<PreviewEntries title={p('entries')} lines={lines} waiting={t('source.waiting')} />}>
      <AlreadyAsked operation={operation} field="loanAccountNo" number={loan.accountNo} />
      <FieldRow id={SOURCE} label={t('source')} error={problem && text(problem)} hint={<AccountEcho text={draft.from} />}>
        <AccountCombobox
          id={SOURCE}
          hinted
          invalid={problem !== undefined}
          readOnly={intent.locked}
          label={t('source')}
          value={draft.from}
          onChange={(value) => {
            change({ from: value })
            setProblem(undefined)
          }}
        />
      </FieldRow>
    </CommandDialog>
  )
}
