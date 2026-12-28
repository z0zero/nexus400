import { useEffect, useMemo, useState } from 'react'
import { authorityOf } from '@/data/catalog'
import { useBank } from '@/data/context'
import type { Account } from '@/data/contract'
import { useDesk, showResult, type DeskOf } from '@/data/desk'
import { completeLines, type DraftLine } from '@/data/posting'
import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { useT, useText, type TextRef } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { loans } from '@/i18n/loans.id'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { compare, formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { JournalEntries } from '@/pages/journal/lines'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { CommandDialog } from '@/ui/CommandDialog'
import { Entries } from '@/ui/Entries'
import { FieldRow } from '@/ui/Field'
import { useAccount } from '@/ui/useAccountOptions'
import type { Collecting } from './desk'
import { sourceProblem, type LoanDetail } from './rules'

const SOURCE = 'loan-source'

interface CollectDialogProps {
  operation: 'LOAN_REPAY' | 'LOAN_PAYOFF'
  desk: DeskOf<Collecting>
  loan: LoanDetail
  title: string
  submit: string
  amount: Decimal
  /** The journal for a paying account, after the rules of the contract. */
  linesFrom: (account: Account) => readonly DraftLine[]
  effect?: string
  onClose: () => void
}

/** Repayment and payoff ask for one thing only: which account pays. The settlement account is the first choice. */
export function CollectDialog({ operation, desk: of, loan, title, submit, amount, linesFrom, effect, onClose }: CollectDialogProps) {
  const t = useT(loans)
  const word = useT(common)
  const text = useText()
  const { client } = useBank()
  const { user } = useSession()
  const { draft, change, intent } = useDesk(of, loan.accountNo)
  const [problem, setProblem] = useState<TextRef>()
  const { data: from } = useAccount(draft.from)
  const lines = useMemo(() => (from && from.currency === 'IDR' ? completeLines(linesFrom(from)) : []), [from, linesFrom])
  const authority = authorityOf(user?.role ?? '', 'IDR')
  const needsApproval = compare(amount, authority) > 0

  const untouched = draft.from === '' && !intent.locked
  useEffect(() => {
    if (untouched) change({ from: formatAccountNo(loan.settlementAccountNo) })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the dialog opens; an emptied field stays empty
  }, [])

  const send = async () => {
    const accountNo = digitsOnly(draft.from)
    const account = accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }).catch(() => from) : undefined
    const found = sourceProblem(draft.from, account, amount)
    setProblem(found)
    if (found) return document.getElementById(SOURCE)?.focus()
    showResult(await intent.send(operation, { loanAccountNo: loan.accountNo, fromAccountNo: accountNo }))
  }

  return (
    <CommandDialog
      title={title}
      intent={intent}
      submit={needsApproval ? t('request.send') : submit}
      onSubmit={() => void send()}
      onSettled={showResult}
      onClose={onClose}
      note={needsApproval ? word('send.overAuthority', { limit: formatMoneyWithSymbol(authority, 'IDR') }) : effect}
      fields={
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
      }
    >
      {lines.length > 0 ? <JournalEntries title={t('entries')} lines={lines} /> : <Entries title={t('entries')} currency="IDR" lines={[]} waiting={t('source.waiting')} />}
    </CommandDialog>
  )
}
