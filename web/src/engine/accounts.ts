/** Account lookup, the common debit and credit checks of SPEC section 4, holds and numbering. */
import { type Product, product } from './catalog'
import type { CommandContext } from './context'
import { reject } from './errors'
import { type Minor, parseMoney } from './money'
import { recordOf } from './state'
import type { Account, EngineState } from './types'

export const productOf = (account: Account): Product => product(account.productCode)
export const controlGl = (account: Account): string => productOf(account).controlGl

export function isTransactional(account: Account): boolean {
  const kind = productOf(account).kind
  return kind === 'SAVINGS' || kind === 'GIRO'
}

export function ledger(account: Account): Minor {
  return parseMoney(account.ledgerBalance)
}

/** The current record. Use after postings, because an earlier reference may be stale in meaning. */
export function accountByNo(state: EngineState, accountNo: string): Account {
  const account = recordOf(state.accounts, accountNo)
  if (!account) throw new RangeError(`Account ${accountNo} is missing`)
  return account
}

export function accountsAscending(state: EngineState): Account[] {
  return Object.keys(state.accounts).sort().map((accountNo) => accountByNo(state, accountNo))
}

export function holdBalance(state: EngineState, accountNo: string): Minor {
  let total = 0n
  for (const hold of Object.values(state.holds)) {
    if (hold.accountNo === accountNo && hold.status === 'ACTIVE') total += parseMoney(hold.amount)
  }
  return total
}

export function availableBalance(state: EngineState, account: Account): Minor {
  if (!isTransactional(account) || account.status === 'CLOSED') return 0n
  return ledger(account) - holdBalance(state, account.accountNo) - parseMoney(productOf(account).minBalance ?? '0.00')
}

export function requireAccount(state: EngineState, accountNo: string, field = 'accountNo'): Account {
  return recordOf(state.accounts, accountNo) ?? reject('ACCOUNT_NOT_FOUND', { field, detail: accountNo })
}

function requireUsable(account: Account, blocking: 'DEBIT' | 'CREDIT', field: string): void {
  const about = { field, detail: account.accountNo }
  if (!isTransactional(account)) reject('PRODUCT_NOT_ELIGIBLE', about)
  if (account.status === 'CLOSED') reject('ACCOUNT_CLOSED', about)
  if (account.restriction === blocking || account.restriction === 'ALL') reject('ACCOUNT_RESTRICTED', about)
}

/** Debit checks after existence. */
export function checkDebit(account: Account, field = 'fromAccountNo', idleAllowed = false): void {
  requireUsable(account, 'DEBIT', field)
  if (idleAllowed) return
  if (account.status === 'INACTIVE') reject('ACCOUNT_INACTIVE', { field, detail: account.accountNo })
  if (account.status === 'DORMANT') reject('ACCOUNT_DORMANT', { field, detail: account.accountNo })
}

/** Credit checks after existence. An inactive account may receive credits. */
export function checkCredit(account: Account, field = 'toAccountNo'): void {
  requireUsable(account, 'CREDIT', field)
  if (account.status === 'DORMANT') reject('ACCOUNT_DORMANT', { field, detail: account.accountNo })
}

export function requireDebitAccount(state: EngineState, accountNo: string, field = 'fromAccountNo'): Account {
  const account = requireAccount(state, accountNo, field)
  checkDebit(account, field)
  return account
}

export function requireCreditAccount(state: EngineState, accountNo: string, field = 'toAccountNo'): Account {
  const account = requireAccount(state, accountNo, field)
  checkCredit(account, field)
  return account
}

/** Existence of both, same account, remaining debit checks, remaining credit checks. */
export function requirePair(state: EngineState, fromNo: string, toNo: string, toField = 'toAccountNo'): [Account, Account] {
  const from = requireAccount(state, fromNo, 'fromAccountNo')
  const to = requireAccount(state, toNo, toField)
  if (fromNo === toNo) reject('SAME_ACCOUNT', { field: toField })
  checkDebit(from)
  checkCredit(to, toField)
  return [from, to]
}

export function requireCurrency(account: Account, currency: string, field = 'fromAccountNo'): void {
  if (account.currency !== currency) reject('CURRENCY_MISMATCH', { field, detail: `${account.currency} is not ${currency}` })
}

export function requireFunds(state: EngineState, account: Account, needed: Minor, field = 'amount'): void {
  if (availableBalance(state, account) < needed) reject('INSUFFICIENT_FUNDS', { field, detail: account.accountNo })
}

/** Next number in the sequence of a branch and product class, or of a branch for customers. */
export function nextNumber(context: CommandContext, prefix: string, width: number): string {
  const next = (context.state.numbering[prefix] ?? 0) + 1
  context.work.put(context.state.numbering, prefix, next)
  return prefix + String(next).padStart(width, '0')
}

export function openAccount(context: CommandContext, fields: { cifNo: string; branch: string; productCode: string; currency: string }): Account {
  const today = context.state.day.businessDate
  const account: Account = {
    accountNo: nextNumber(context, fields.branch + product(fields.productCode).class, 6),
    cifNo: fields.cifNo,
    branch: fields.branch,
    productCode: fields.productCode,
    currency: fields.currency,
    status: 'ACTIVE',
    restriction: 'NONE',
    ledgerBalance: '0.00',
    accruedInterest: '0.000000',
    accruedPosted: '0.00',
    openedOn: today,
    closedOn: null,
    lastCustomerTxnOn: today,
    reactivatedOn: null,
    accrualDate: null,
  }
  context.work.put(context.state.accounts, account.accountNo, account)
  return account
}

/** Account number as shown to people: 001-400-000001. */
export function displayAccount(accountNo: string): string {
  return accountNo.length === 12 ? `${accountNo.slice(0, 3)}-${accountNo.slice(3, 6)}-${accountNo.slice(6)}` : accountNo
}
