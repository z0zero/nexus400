import { feeOf } from '@/data/catalog'
import type { Account } from '@/data/contract'
import { transfer } from '@/i18n/transfer.id'
import { isZero, type Decimal } from '@/lib/money'
import { accountProblem, amountOf, amountProblem, fundsProblem, messageOf, problemsOf, type Problem } from '@/ui/posting/checks'
import { completeJournal, onAccount, type PostingLine } from '@/ui/posting/lines'

export interface TransferDraft {
  from: string
  to: string
  amount: string
  narrative: string
}

export type TransferField = keyof TransferDraft

export const EMPTY_DRAFT: TransferDraft = { from: '', to: '', amount: '', narrative: '' }

/**
 * Checks that can be explained at a field before anything is sent. The engine repeats all of them and has the
 * last word; limits and authority are left to it, because they depend on what else was posted today.
 */
export function checkTransfer(draft: TransferDraft, from: Account | undefined, to: Account | undefined): readonly Problem<TransferField>[] {
  const currency = from?.currency ?? 'IDR'
  return problemsOf<TransferField>([
    ['from', accountProblem(draft.from, from, 'DEBIT', 'ANY')],
    ['to', accountProblem(draft.to, to, 'CREDIT', 'ANY')],
    ['to', from && to && from.accountNo === to.accountNo ? transfer.ref('error.same') : undefined, ['from']],
    ['to', from && to && from.currency !== to.currency ? messageOf(transfer, 'error.currency', { from: from.currency, to: to.currency }) : undefined, ['from']],
    ['amount', amountProblem(draft.amount, currency)],
    ['amount', fundsProblem(from, amountOf(draft.amount, currency), feeOf('TRANSFER_INTERNAL', currency)), ['from']],
  ])
}

/** The journal this transfer would create, inter-branch lines included, after SPEC section 3. */
export function transferLines(from: Account | undefined, to: Account | undefined, amount: Decimal | undefined): readonly PostingLine[] {
  if (!from || !to || !amount || isZero(amount) || from.currency !== to.currency || from.accountNo === to.accountNo) return []
  return completeJournal([onAccount(from, 'D', amount), onAccount(to, 'C', amount)])
}
