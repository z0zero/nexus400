import { HEAD_OFFICE, roles } from '../catalog'
import type { CommandContext, Effect, Prepared } from '../context'
import { reject } from '../errors'
import { type Minor, formatMoney } from '../money'
import { type JournalDraft, postJournal } from '../journal'
import type { Account, Journal, User } from '../types'

/** Result fields that the contract names for the operation. */
type Result = Readonly<Record<string, unknown>>

export function isBranchScoped(user: User): boolean {
  return roles.get(user.role)?.scope === 'BRANCH'
}

export const isFinance = (user: User): boolean => user.role === 'FINANCE'
export const isManualJournal = (journal: Journal | undefined): boolean => journal?.txnCode === 'GLJ'

/** Account services belong to the branch of the account. Payments and inquiries do not. */
export function requireBranch(context: CommandContext, branch: string, field: string): void {
  if (isBranchScoped(context.user) && branch !== context.user.branch) reject('BRANCH_SCOPE', { field, detail: branch })
}

/**
 * Maker's branch for branch-scoped users. Other makers use the branch of the account the command
 * names as the one to debit, and head office when it names none.
 */
export function originFor(context: CommandContext, namedDebit?: Account): string {
  if (isBranchScoped(context.user)) return context.user.branch
  return namedDebit?.branch ?? HEAD_OFFICE
}

export function amountText(amount: Minor, currency: string): string {
  return `${currency} ${formatMoney(amount)}`
}

/** A change without a journal and without an authority amount. It answers with the result fields of the contract, if there are any. */
export function completed(originBranch: string, summary: string, change: () => Result | void): Prepared {
  return { originBranch, summary, authority: null, post: () => ({ journal: null, result: change() ?? null }) }
}

/** An effect that must produce a journal, because its amount is known to be positive. */
export function postRequired(context: CommandContext, draft: JournalDraft): Journal {
  const journal = postJournal(context, draft)
  if (!journal) throw new RangeError(`${draft.txnCode} produced no journal`)
  return journal
}

export function posted(journal: Journal, result: Result | null = null): Effect {
  return { journal, result }
}
