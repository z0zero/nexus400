import type { Account, Journal, Schemas } from '@/data/contract'
import { tillDifferenceAuthorityOf } from '@/data/catalog'
import { till as words } from '@/i18n/till.id'
import { add, compare, formatMoneyWithSymbol, fromMinor, isZero, subtract, toMinor, type Decimal } from '@/lib/money'
import { countedAmount, RUPIAH_NOTES, type Pieces } from '@/ui/DenominationCount'
import { accountProblem, amountOf, amountProblem, fundsProblem, messageOf, problemsOf, type Problem } from '@/ui/posting/checks'

export type Till = Schemas['Till']
export type CashKind = 'deposit' | 'withdrawal'

export interface CashDraft {
  account: string
  amount: string
  narrative: string
  pieces: Pieces
}

export const EMPTY_CASH: CashDraft = { account: '', amount: '', narrative: '', pieces: {} }

/** Requests that move cash once someone approves them. */
export const CASH_REQUESTS: readonly string[] = ['TILL_OPEN', 'TILL_CLOSE', 'CASH_DEPOSIT', 'CASH_WITHDRAWAL']

/** First input of the count. A problem with the count as a whole takes the focus there. */
export const COUNT_FIELD = `pieces-${RUPIAH_NOTES[0]}`
const SMALLEST = BigInt(RUPIAH_NOTES.at(-1)!) * 100n

export const isCounted = (pieces: Pieces): boolean => Object.values(pieces).some((count) => count !== '')
const inHundreds = (amount: Decimal): boolean => toMinor(amount) % SMALLEST === 0n
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

/** The fewest notes and coins that make up an amount, largest first. */
export function fewestNotes(amount: Decimal): Pieces {
  let rest = toMinor(amount)
  const pieces: Record<number, string> = {}
  for (const note of RUPIAH_NOTES) {
    const value = BigInt(note) * 100n
    if (rest >= value) pieces[note] = String(rest / value)
    rest %= value
  }
  return pieces
}

/** Everything a teller can correct before the engine is asked. The notes have to match the amount, because cash cannot be corrected later. */
export function checkCash(kind: CashKind, draft: CashDraft, account: Account | undefined, till: Till | undefined): readonly Problem[] {
  const amount = amountOf(draft.amount)
  const counted = countedAmount(draft.pieces)
  return problemsOf([
    ['account', accountProblem(draft.account, account, kind === 'deposit' ? 'CREDIT' : 'DEBIT')],
    ['amount', amountProblem(draft.amount)],
    ['amount', amount && !inHundreds(amount) ? words.ref('error.hundreds') : undefined],
    ['amount', kind === 'withdrawal' ? fundsProblem(account, amount) : undefined, ['account']],
    ['amount', kind === 'withdrawal' && till && amount && compare(till.expectedAmount, amount) < 0 ? messageOf(words, 'error.tillShort', { amount: rp(till.expectedAmount) }) : undefined],
    [COUNT_FIELD, !isCounted(draft.pieces) ? words.ref('error.count.empty') : amount && compare(counted, amount) !== 0 ? messageOf(words, 'error.count.differs', { counted: rp(counted), amount: rp(amount) }) : undefined, ['amount']],
  ])
}

export interface ClosingVerdict {
  /** Counted minus expected. */
  difference: Decimal
  size: Decimal
  /** Differences of the same owner that were closed earlier today, without their signs. */
  earlier: Decimal
  /** What the requester may close per day without a second person. */
  limit: Decimal
  needsApproval: boolean
}

const sizeOf = (amount: Decimal): Decimal => (compare(amount, '0.00') < 0 ? subtract('0.00', amount) : amount)

export const differencesOf = (sessions: readonly Till[]): Decimal => sessions.reduce((sum, { differenceAmount }) => add(sum, sizeOf(differenceAmount ?? '0.00')), '0.00')

/** SPEC section 5: a difference needs a second person when it is on a colleague's till or passes the daily limit of the role. */
export function closingVerdict({ counted, till, sessions, role, own }: { counted: Decimal; till: Till; sessions: readonly Till[]; role: string; own: boolean }): ClosingVerdict {
  const difference = subtract(counted, till.expectedAmount)
  const size = sizeOf(difference)
  // While nobody knows what became of a closing, the till itself can be among the closed ones.
  const earlier = differencesOf(sessions.filter(({ tillId, userId, status }) => tillId !== till.tillId && userId === till.userId && status === 'CLOSED'))
  const limit = tillDifferenceAuthorityOf(role)
  return { difference, size, earlier, limit, needsApproval: !isZero(size) && (!own || compare(add(earlier, size), limit) > 0) }
}

export interface CashMovement {
  journal: Journal
  direction: 'in' | 'out'
  /** Cash in the till after this movement. */
  after: Decimal
}

const DIRECTION: Readonly<Record<string, 'in' | 'out'>> = { TIL: 'in', DEP: 'in', WDL: 'out' }

/**
 * The cash book of one till session, newest first, from the journals of its owner. It starts at the last opening.
 * Undefined when the movements do not add up to the expected cash, for example because a colleague reversed one of
 * them: a running balance that is wrong is worse than none.
 */
export function cashBook(journals: readonly Journal[], expected: Decimal): readonly CashMovement[] | undefined {
  const start = journals.findIndex(({ txnCode }) => txnCode === 'TIL')
  if (start < 0) return undefined
  const codeOf = new Map(journals.map(({ reference, txnCode }) => [reference, txnCode]))
  const book: CashMovement[] = []
  let balance = 0n
  for (const journal of journals.slice(0, start + 1).toReversed()) {
    const original = journal.reversalOf ? DIRECTION[codeOf.get(journal.reversalOf) ?? ''] : undefined
    const direction = journal.reversalOf ? original && (original === 'in' ? 'out' : 'in') : DIRECTION[journal.txnCode]
    if (!direction) continue
    balance += direction === 'in' ? toMinor(journal.amount) : -toMinor(journal.amount)
    book.unshift({ journal, direction, after: fromMinor(balance) })
  }
  return balance === toMinor(expected) ? book : undefined
}

export interface Balancing {
  /** Expected cash of the open tills, from the till records. */
  records: Decimal
  /** Balance of GL 1020. */
  ledger: Decimal
  difference: Decimal
}

/** The till records and the ledger are kept apart, so they have to agree on the cash that is out of the vault. */
export function balanceTills(tills: readonly Till[], tellerCash: Decimal): Balancing {
  const records = add('0.00', ...tills.filter(({ status }) => status === 'OPEN').map(({ expectedAmount }) => expectedAmount))
  return { records, ledger: tellerCash, difference: subtract(records, tellerCash) }
}
