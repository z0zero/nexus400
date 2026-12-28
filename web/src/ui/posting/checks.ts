import type { Account } from '@/data/contract'
import { common } from '@/i18n/common.id'
import { fill, type Dictionary, type TextRef, type Values } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { posting } from '@/i18n/posting.id'
import { add, compare, formatMoneyWithSymbol, parseAmount, type Decimal } from '@/lib/money'

/** Something to correct at one field before anything is sent. */
export interface Problem<Field extends string = string> {
  field: Field
  text: TextRef
}

/** One message in both languages with its values filled in. */
export function messageOf<Key extends string>(source: Dictionary<Key>, key: Key, values?: Values): TextRef {
  const { en, id } = source.ref(key)
  return { en: fill(en, values), id: fill(id, values) }
}

/** Keeps the first problem per field, because one correction at a time is enough. */
export function problemsOf<Field extends string>(found: readonly (readonly [Field, TextRef | undefined])[]): readonly Problem<Field>[] {
  const problems = new Map<Field, TextRef>()
  for (const [field, text] of found) if (text && !problems.has(field)) problems.set(field, text)
  return [...problems].map(([field, text]) => ({ field, text }))
}

/**
 * Checks an account the way the engine does, for the side that is posted. Payments and cash are in rupiah only.
 * The engine repeats every check and has the last word.
 */
export function accountProblem(text: string, account: Account | undefined, side: 'DEBIT' | 'CREDIT'): TextRef | undefined {
  if (!text.trim()) return messageOf(posting, side === 'DEBIT' ? 'error.from.empty' : 'error.to.empty')
  if (!account || (account.kind !== 'SAVINGS' && account.kind !== 'GIRO')) return messageOf(posting, 'error.unknownAccount', { number: text.trim() })
  if (account.status === 'CLOSED') return errorText('ACCOUNT_CLOSED')
  if (account.status === 'DORMANT') return errorText('ACCOUNT_DORMANT')
  if (side === 'DEBIT' && account.status === 'INACTIVE') return errorText('ACCOUNT_INACTIVE')
  if (account.restriction === 'ALL' || account.restriction === side) return errorText('ACCOUNT_RESTRICTED')
  if (account.currency !== 'IDR') return messageOf(posting, 'error.rupiahOnly', { currency: account.currency })
  return undefined
}

export function amountProblem(text: string): TextRef | undefined {
  const parsed = parseAmount(text, 'IDR')
  return parsed.ok ? undefined : common.ref(`amount.${parsed.problem}`)
}

/** The available balance has to cover the amount and the fee. */
export function fundsProblem(account: Account | undefined, amount: Decimal | undefined, fee: Decimal = '0.00'): TextRef | undefined {
  if (!account || !amount || compare(account.availableBalance, add(amount, fee)) >= 0) return undefined
  return messageOf(posting, compare(fee, '0.00') > 0 ? 'error.fundsWithFee' : 'error.funds', { available: formatMoneyWithSymbol(account.availableBalance, 'IDR'), fee: formatMoneyWithSymbol(fee, 'IDR') })
}

/** What was typed as an amount in rupiah, or undefined while it is not one. */
export function rupiah(text: string): Decimal | undefined {
  const parsed = parseAmount(text, 'IDR')
  return parsed.ok ? parsed.value : undefined
}
