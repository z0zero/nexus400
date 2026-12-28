import { accountByNo, availableBalance } from '../accounts'
import { BASE_CURRENCY, INTER_BRANCH_GL, txnCodes } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { type DraftLine, findJournal } from '../journal'
import { type Minor, formatMoney, parseMoney, sum } from '../money'
import { expectedCash, moveCash } from '../tills'
import type { EngineState, Journal, Till } from '../types'
import { requireVaultCash } from '../vault'
import { amountText, isFinance, isManualJournal, originFor, postRequired, posted, requireBranch } from './shared'

export function reversedLines(journal: Journal): DraftLine[] {
  return journal.lines.map((line) => ({
    branch: line.branch, gl: line.gl, accountNo: line.accountNo, currency: line.currency,
    drCr: line.drCr === 'D' ? 'C' : 'D', amount: parseMoney(line.amount),
  }))
}

/** Posts a compensating journal. Inter-branch lines are swapped too, so no new ones are needed. */
export function postReversal(context: CommandContext, original: Journal, originBranch: string, narrative: string): Journal {
  return postRequired(context, {
    txnCode: 'REV', originBranch, narrative, reversalOf: original.reference, lines: reversedLines(original),
    ...(original.tillId === null ? {} : { tillId: original.tillId }),
  })
}

/** Paid out to a biller or merchant on the next date, so the money can no longer be taken back. */
const SAME_DAY_ONLY: ReadonlySet<string> = new Set(['BIL', 'QRP'])

/** Cash journals are reversible only on their own date while the original till session is open. */
function requireOriginalTill(context: CommandContext, original: Journal): Till | null {
  if (SAME_DAY_ONLY.has(original.txnCode) && original.businessDate !== context.state.day.businessDate) {
    return reject('NOT_REVERSIBLE', { field: 'reference', detail: `${original.txnCode} is reversible on ${original.businessDate} only` })
  }
  if (original.txnCode !== 'DEP' && original.txnCode !== 'WDL') return null
  const till = original.tillId === null ? undefined : context.state.tills[original.tillId]
  if (!till || till.status !== 'OPEN' || original.businessDate !== context.state.day.businessDate) {
    return reject('NOT_REVERSIBLE', { field: 'reference', detail: 'the original till session is no longer open' })
  }
  return till
}

/** Amounts the reversal takes from accounts, meaning the original credits. */
function debitsByAccount(original: Journal): Map<string, Minor> {
  const debits = new Map<string, Minor>()
  for (const line of original.lines) {
    if (line.accountNo !== null && line.drCr === 'C') debits.set(line.accountNo, (debits.get(line.accountNo) ?? 0n) + parseMoney(line.amount))
  }
  return debits
}

/** A closed account can neither pay nor receive: a credit would leave money on a closed account. */
export function requireOpenAccounts(state: EngineState, original: Journal, field: string): void {
  for (const line of original.lines) {
    if (line.accountNo !== null && accountByNo(state, line.accountNo).status === 'CLOSED') reject('ACCOUNT_CLOSED', { field, detail: line.accountNo })
  }
}

/** Debits outside GL 1900 in the currency of the first debit line. */
function reversalAuthority(original: Journal): { amount: Minor; currency: string } {
  const debits = original.lines.filter((line) => line.drCr === 'D')
  const currency = debits[0]?.currency ?? BASE_CURRENCY
  return { currency, amount: sum(debits.filter((line) => line.gl !== INTER_BRANCH_GL && line.currency === currency).map((line) => parseMoney(line.amount))) }
}

function checkFunds({ state }: CommandContext, original: Journal): void {
  for (const [accountNo, amount] of debitsByAccount(original)) {
    if (availableBalance(state, accountByNo(state, accountNo)) < amount) reject('INSUFFICIENT_FUNDS', { field: 'reference', detail: accountNo })
  }
}

export const reversalHandlers: HandlerTable = {
  REVERSAL: (context, payload) => {
    const { state } = context
    const original = findJournal(state, payload.reference) ?? reject('JOURNAL_NOT_FOUND', { field: 'reference', detail: payload.reference })
    if (!txnCodes.get(original.txnCode)?.reversible) reject('NOT_REVERSIBLE', { field: 'reference', detail: original.txnCode })
    if (state.reversals[original.reference] !== undefined) reject('ALREADY_REVERSED', { field: 'reference', detail: state.reversals[original.reference] })
    if (isFinance(context.user) !== isManualJournal(original)) reject('FORBIDDEN', { field: 'reference', detail: `${context.user.role} may not reverse ${original.txnCode}` })
    requireBranch(context, original.originBranch, 'reference')
    const till = requireOriginalTill(context, original)
    requireOpenAccounts(state, original, 'reference')
    checkFunds(context, original)
    const { amount, currency } = reversalAuthority(original)
    if (till && original.txnCode === 'DEP' && expectedCash(till) < amount) reject('TILL_INSUFFICIENT_CASH', { field: 'reference', detail: formatMoney(expectedCash(till)) })
    if (isManualJournal(original)) requireVaultCash(state, reversedLines(original), 'reference')

    const originBranch = originFor(context)
    return {
      originBranch,
      summary: `Reversal of ${original.reference} ${original.txnCode} ${amountText(amount, currency)}`,
      authority: isManualJournal(original) ? null : { amount, currency },
      post: () => {
        const journal = postReversal(context, original, originBranch, `Reversal of ${original.reference}: ${payload.reason}`)
        if (till) moveCash(context, till, original.txnCode === 'DEP' ? 'OUT' : 'IN', amount)
        return posted(journal, { reversalOf: original.reference })
      },
    }
  },
}
