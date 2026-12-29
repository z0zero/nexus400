import type { Account } from '@/data/contract'
import { common } from '@/i18n/common.id'
import { fill, type Dictionary, type TextRef, type Values } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { posting } from '@/i18n/posting.id'
import { add, compare, formatMoneyWithSymbol, isZero, parseAmount, type Decimal } from '@/lib/money'

/** Something to correct at one field before anything is sent. */
export interface Problem<Field extends string = string> {
  field: Field
  text: TextRef
  /** Other fields the text compares this one with. Changing one of them makes the text old, so it goes as well. */
  against?: readonly string[] | undefined
}

/** One message in both languages with its values filled in. */
export function messageOf<Key extends string>(source: Dictionary<Key>, key: Key, values?: Values): TextRef {
  const { en, id } = source.ref(key)
  return { en: fill(en, values), id: fill(id, values) }
}

/** A field, what is wrong with it if anything, and the other fields that text depends on. */
export type Finding<Field extends string = string> = readonly [field: Field, text: TextRef | undefined, against?: readonly string[] | undefined]

/** Keeps the first problem per field, because one correction at a time is enough. */
export function problemsOf<Field extends string>(found: readonly Finding<Field>[]): readonly Problem<Field>[] {
  const problems = new Map<Field, Problem<Field>>()
  for (const [field, text, against] of found) if (text && !problems.has(field)) problems.set(field, { field, text, ...(against && { against }) })
  return [...problems.values()]
}

export type Side = 'DEBIT' | 'CREDIT'
export type AccountObstacle = 'CLOSED' | 'RESTRICTED' | 'INACTIVE' | 'DORMANT'

/** What stops money on this side of an account, in the order of the account checks of SPEC section 5. An inactive account still takes credits. */
export function obstacleOf({ status, restriction }: Pick<Account, 'status' | 'restriction'>, side: Side): AccountObstacle | undefined {
  if (status === 'CLOSED') return 'CLOSED'
  if (restriction === 'ALL' || restriction === side) return 'RESTRICTED'
  if (status === 'INACTIVE' && side === 'DEBIT') return 'INACTIVE'
  return status === 'DORMANT' ? 'DORMANT' : undefined
}

/** Savings and giro accounts take postings from the desk. Deposits and loans have commands of their own. */
export const isTransactional = ({ kind }: Pick<Account, 'kind'>): boolean => kind === 'SAVINGS' || kind === 'GIRO'

/**
 * Checks an account the way the engine does, for the side that is posted. Most commands are in rupiah only.
 * The engine repeats every check and has the last word.
 */
export function accountProblem(text: string, account: Account | undefined, side: Side, currency: 'IDR' | 'ANY' = 'IDR'): TextRef | undefined {
  if (!text.trim()) return messageOf(posting, side === 'DEBIT' ? 'error.from.empty' : 'error.to.empty')
  if (!account || !isTransactional(account)) return messageOf(posting, 'error.unknownAccount', { number: text.trim() })
  const obstacle = obstacleOf(account, side)
  if (obstacle) return errorText(`ACCOUNT_${obstacle}`)
  if (currency === 'IDR' && account.currency !== 'IDR') return messageOf(posting, 'error.rupiahOnly', { currency: account.currency })
  return undefined
}

export function amountProblem(text: string, currency = 'IDR'): TextRef | undefined {
  const parsed = parseAmount(text, currency)
  return parsed.ok ? undefined : common.ref(`amount.${parsed.problem}`)
}

/** How many decimals an amount may have depends on its currency, and so on the accounts that give it. Every other mistake is one of the amount alone. */
export function amountFinding(text: string, currency: string, accounts: readonly string[]): Finding<'amount'> {
  const parsed = parseAmount(text, currency)
  return ['amount', amountProblem(text, currency), !parsed.ok && parsed.problem === 'SCALE' ? accounts : undefined]
}

/** The available balance has to cover the amount and the fee. */
export function fundsProblem(account: Account | undefined, amount: Decimal | undefined, fee: Decimal = '0.00'): TextRef | undefined {
  if (!account || !amount || compare(account.availableBalance, add(amount, fee)) >= 0) return undefined
  return messageOf(posting, isZero(fee) ? 'error.funds' : 'error.fundsWithFee', { available: formatMoneyWithSymbol(account.availableBalance, account.currency), fee: formatMoneyWithSymbol(fee, account.currency) })
}

/** What was typed as an amount, or undefined while it is not one. */
export function amountOf(text: string, currency = 'IDR'): Decimal | undefined {
  const parsed = parseAmount(text, currency)
  return parsed.ok ? parsed.value : undefined
}
