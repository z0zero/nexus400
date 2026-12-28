import type { Account } from '@/data/contract'
import { feeOf } from '@/data/catalog'
import { errorText } from '@/i18n/errors'
import { fill, type TextRef, type Values } from '@/i18n/core'
import { transfer } from '@/i18n/transfer.id'
import { common } from '@/i18n/common.id'
import { add, compare, formatMoneyWithSymbol, isZero, parseAmount, type Decimal } from '@/lib/money'

export interface TransferDraft {
  from: string
  to: string
  amount: string
  narrative: string
}

export type TransferField = keyof TransferDraft

export interface Problem {
  field: TransferField
  text: TextRef
}

export const EMPTY_DRAFT: TransferDraft = { from: '', to: '', amount: '', narrative: '' }

export const isUntouched = (draft: TransferDraft): boolean => Object.values(draft).every((text) => text.trim() === '')

const message = (key: Parameters<typeof transfer.ref>[0], values?: Values): TextRef => {
  const { en, id } = transfer.ref(key)
  return { en: fill(en, values), id: fill(id, values) }
}

function accountProblem(text: string, account: Account | undefined, side: 'from' | 'to'): TextRef | undefined {
  if (!text.trim()) return message(`error.${side}.empty`)
  if (!account || (account.kind !== 'SAVINGS' && account.kind !== 'GIRO')) return message('error.unknownAccount', { number: text.trim() })
  if (account.status === 'CLOSED') return errorText('ACCOUNT_CLOSED')
  if (account.status === 'DORMANT') return errorText('ACCOUNT_DORMANT')
  if (side === 'from' && account.status === 'INACTIVE') return errorText('ACCOUNT_INACTIVE')
  if (account.restriction === 'ALL' || account.restriction === (side === 'from' ? 'DEBIT' : 'CREDIT')) return errorText('ACCOUNT_RESTRICTED')
  return undefined
}

/**
 * Checks that can be explained at a field before anything is sent. The engine repeats all of them and has the
 * last word; limits and authority are left to it, because they depend on what else was posted today.
 */
export function checkTransfer(draft: TransferDraft, from: Account | undefined, to: Account | undefined): readonly Problem[] {
  const problems: Problem[] = []
  const report = (field: TransferField, text: TextRef | undefined) => {
    if (text && !problems.some((problem) => problem.field === field)) problems.push({ field, text })
  }
  report('from', accountProblem(draft.from, from, 'from'))
  report('to', accountProblem(draft.to, to, 'to'))
  if (from && to && from.accountNo === to.accountNo) report('to', message('error.same'))
  if (from && to && from.currency !== to.currency) report('to', message('error.currency', { from: from.currency, to: to.currency }))
  const currency = from?.currency ?? 'IDR'
  const amount = parseAmount(draft.amount, currency)
  if (!amount.ok) report('amount', common.ref(`amount.${amount.problem}`))
  else if (from && compare(from.availableBalance, add(amount.value, feeOf('TRANSFER_INTERNAL', currency))) < 0) report('amount', message('error.funds', { amount: formatMoneyWithSymbol(from.availableBalance, currency) }))
  return problems
}

export interface PreviewLine {
  account?: Account
  /** Branch of a GL line. Account lines post at the branch of the account. */
  branch: string
  gl: string
  drCr: 'D' | 'C'
  amount: Decimal
}

/** The journal this transfer would create, inter-branch lines included, after SPEC section 3. */
export function previewLines(from: Account | undefined, to: Account | undefined, amount: Decimal | undefined): readonly PreviewLine[] {
  if (!from || !to || !amount || isZero(amount) || from.currency !== to.currency || from.accountNo === to.accountNo) return []
  const lines: PreviewLine[] = [
    { account: from, branch: from.branch, gl: from.controlGl, drCr: 'D', amount },
    { account: to, branch: to.branch, gl: to.controlGl, drCr: 'C', amount },
  ]
  if (from.branch === to.branch) return lines
  const sides: PreviewLine[] = [
    { branch: from.branch, gl: '1900', drCr: 'C', amount },
    { branch: to.branch, gl: '1900', drCr: 'D', amount },
  ]
  return [...lines, ...sides.sort((left, right) => left.branch.localeCompare(right.branch))]
}
