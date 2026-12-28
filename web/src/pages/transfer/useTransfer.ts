import { useMemo, useState } from 'react'
import { authorityOf, feeOf } from '@/data/catalog'
import { useBank } from '@/data/context'
import type { Account, PayloadOf } from '@/data/contract'
import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { useIntent } from '@/data/useIntent'
import { freshIntent, type IntentPhase } from '@/data/intent'
import { useText, useT } from '@/i18n/core'
import { transfer } from '@/i18n/transfer.id'
import { useNames } from '@/i18n/useNames'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { compare, parseAmount } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import type { EntryLine } from '@/ui/Entries'
import { tidyAmount } from '@/ui/MoneyInput'
import { useAccount } from '@/ui/useAccountOptions'
import { transferDesk, type Era } from './desk'
import { checkTransfer, EMPTY_DRAFT, isUntouched, previewLines, type Problem, type TransferDraft, type TransferField } from './rules'

export type TransferControls = ReturnType<typeof useTransfer>

/** Where the transfer page goes with an answer: to the receipt, or to the request that waits for approval. */
const toResult = (after: IntentPhase) => {
  if (after.at !== 'DONE') return
  if (after.result.reference) navigate(`/receipt/${after.result.reference}`)
  else if (after.result.approvalId) navigate(`/approvals/${after.result.approvalId}`)
}

/** Everything both interfaces share: one draft, one set of checks, one request key. */
export function useTransfer(leave: (after: IntentPhase) => void = toResult) {
  const t = useT(transfer)
  const text = useText()
  const name = useNames()
  const { client } = useBank()
  const { user } = useSession()
  const [desk] = useState(() => {
    const own = transferDesk(user?.userId ?? '')
    if (own.intent.get().phase.at === 'DONE') {
      own.intent.set(freshIntent()) // the receipt was shown; coming back means a new transfer
      own.draft.set(EMPTY_DRAFT)
    }
    return own
  })
  const draft = useStore(desk.draft)
  const view = useStore(desk.view)
  const field = useStore(desk.field)
  const intent = useIntent(desk.intent)
  const { data: from } = useAccount(draft.from)
  const { data: to } = useAccount(draft.to)
  const [problems, setProblems] = useState<readonly Problem[]>([])
  const [attempt, setAttempt] = useState(0)
  const [checking, setChecking] = useState(false)

  const currency = from?.currency ?? to?.currency ?? 'IDR'
  const parsed = parseAmount(draft.amount, currency)
  const amount = parsed.ok ? parsed.value : undefined
  const phase = intent.phase.at
  const reviewing = phase === 'REVIEW' || phase === 'SENDING'

  const lines = useMemo<readonly EntryLine[]>(
    () =>
      previewLines(from, to, amount).map((line) => ({
        id: `${line.gl}-${line.branch}-${line.drCr}`,
        name: line.account?.customerName ?? t('entries.interbranch'),
        detail: line.account ? formatAccountNo(line.account.accountNo) : t('entries.gl', { gl: line.gl, branch: name('branch', line.branch) }),
        drCr: line.drCr,
        amount: line.amount,
      })),
    [from, to, amount, t, name],
  )

  const change = (next: Partial<TransferDraft>) => {
    if (intent.locked || reviewing) return
    desk.draft.set((current) => ({ ...current, ...next }))
    const changed = Object.keys(next)
    setProblems((current) => current.filter((problem) => !changed.includes(problem.field)))
    if (phase === 'CONFLICT') intent.restart()
    else if (phase !== 'DRAFT') intent.setPhase({ at: 'DRAFT' })
  }

  /** Reads both accounts again, because a balance on the screen can be minutes old. */
  const review = async () => {
    if (checking || intent.locked || reviewing) return
    setChecking(true)
    desk.draft.set((current) => ({ ...current, amount: tidyAmount(current.amount, currency) })) // Enter submits without leaving the field
    try {
      const read = (entry: string) => {
        const accountNo = digitsOnly(entry)
        return accountNo.length === 12 ? readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined
      }
      const [debit, credit] = await Promise.all([read(draft.from), read(draft.to)])
      const found = checkTransfer(draft, debit, credit)
      setProblems(found)
      setAttempt((count) => count + 1)
      if (found.length === 0) intent.setPhase({ at: 'REVIEW' })
    } catch {
      intent.setPhase({ at: 'REVIEW' }) // the accounts could not be read again; sending will say why
    } finally {
      setChecking(false)
    }
  }

  const post = async () => {
    if (phase !== 'REVIEW' || !amount) return
    const payload: PayloadOf<'TRANSFER_INTERNAL'> = { fromAccountNo: digitsOnly(draft.from), toAccountNo: digitsOnly(draft.to), amount, ...(draft.narrative.trim() ? { narrative: draft.narrative.trim() } : {}) }
    leave(await intent.send('TRANSFER_INTERNAL', payload, view.era === '5250' ? '5250' : 'TELLER'))
  }

  const authority = authorityOf(user?.role ?? '', currency)
  return {
    draft,
    view,
    field,
    from: from as Account | undefined,
    to: to as Account | undefined,
    currency,
    amount,
    fee: feeOf('TRANSFER_INTERNAL', currency),
    lines,
    authority,
    needsApproval: amount !== undefined && compare(amount, authority) > 0,
    problems: problems.map((problem) => ({ field: problem.field, text: text(problem.text) })),
    attempt,
    checking,
    intent,
    reviewing,
    readOnly: intent.locked || reviewing,
    untouched: isUntouched(draft),
    change,
    review,
    post,
    backToDraft: () => intent.setPhase({ at: 'DRAFT' }),
    leave,
    discard: () => {
      desk.draft.set(EMPTY_DRAFT)
      intent.restart()
      setProblems([])
    },
    setField: (next: TransferField | undefined) => desk.field.set(next),
    setEra: (era: Era) => desk.view.set((current) => ({ ...current, era })),
    setCompare: (compare: boolean) => desk.view.set((current) => ({ ...current, compare })),
  }
}
