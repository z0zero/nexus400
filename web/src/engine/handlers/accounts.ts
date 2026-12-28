import {
  accountByNo, availableBalance, checkCredit, checkDebit, displayAccount, isTransactional, ledger, nextNumber, openAccount, requireAccount, requireCurrency,
} from '../accounts'
import { BASE_CURRENCY, products } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { onAccount, onGl, postJournal } from '../journal'
import { formatMoney, parseMoney } from '../money'
import { isUnresolved } from '../orders'
import { interestTax } from '../rules/interest'
import type { Account, EngineState } from '../types'
import { postingAmount } from '../validation'
import { completed, originFor, requireBranch } from './shared'

/** Existence, then the branch rule for account services. */
function requireServedAccount(context: CommandContext, accountNo: string): Account {
  const account = requireAccount(context.state, accountNo)
  requireBranch(context, account.branch, 'accountNo')
  return account
}

function requireOpenDeposit(context: CommandContext, accountNo: string): Account {
  const account = requireServedAccount(context, accountNo)
  if (!isTransactional(account)) reject('PRODUCT_NOT_ELIGIBLE', { field: 'accountNo', detail: accountNo })
  if (account.status === 'CLOSED') reject('ACCOUNT_CLOSED', { field: 'accountNo', detail: accountNo })
  return account
}

/** The first obligation that keeps an account open, or null. */
function obligation(state: EngineState, accountNo: string): string | null {
  if (Object.values(state.holds).some((hold) => hold.accountNo === accountNo && hold.status === 'ACTIVE')) return 'active hold'
  if (Object.values(state.termDeposits).some((item) => item.linkedAccountNo === accountNo && item.status === 'ACTIVE')) return 'linked term deposit'
  if (Object.values(state.loans).some((item) => item.settlementAccountNo === accountNo && item.status === 'ACTIVE')) return 'loan settlement account'
  if (Object.values(state.virtualAccounts).some((item) => item.accountNo === accountNo && item.status === 'ACTIVE')) return 'virtual account'
  if (Object.values(state.orders).some((order) => order.accountNo === accountNo && isUnresolved(order))) return 'unresolved payment order'
  return null
}

function requirePayoutAccount(state: EngineState, account: Account, payoutNo: string): Account {
  const payout = requireAccount(state, payoutNo, 'payoutAccountNo')
  if (payoutNo === account.accountNo) reject('SAME_ACCOUNT', { field: 'payoutAccountNo' })
  checkCredit(payout, 'payoutAccountNo')
  requireCurrency(payout, account.currency, 'payoutAccountNo')
  return payout
}

function closeAccount(context: CommandContext, account: Account, payout: Account | null): ReturnType<typeof postJournal> {
  const gross = parseMoney(account.accruedPosted)
  const tax = interestTax(context.state, gross, account.currency, ledger(account))
  const total = ledger(account) + gross - tax
  const { branch, currency } = account
  const journal = postJournal(context, {
    txnCode: 'CLS',
    originBranch: originFor(context),
    lines: [
      onGl(branch, '2100', currency, 'D', gross),
      onAccount(account, 'C', gross),
      onAccount(account, 'D', tax),
      onGl(branch, '2200', currency, 'C', tax),
      onAccount(account, 'D', total),
      ...(payout ? [onAccount(payout, 'C', total)] : []),
    ],
  })
  context.work.patch(account, { status: 'CLOSED', closedOn: context.state.day.businessDate, accruedInterest: '0.000000', accruedPosted: '0.00' })
  return journal
}

export const accountHandlers: HandlerTable = {
  ACCOUNT_OPEN: (context, payload) => {
    const { state } = context
    const customer = state.customers[payload.cifNo] ?? reject('CUSTOMER_NOT_FOUND', { field: 'cifNo', detail: payload.cifNo })
    if (customer.status !== 'ACTIVE') reject('CUSTOMER_INACTIVE', { field: 'cifNo', detail: payload.cifNo })
    if (payload.branch !== context.user.branch) reject('BRANCH_SCOPE', { field: 'branch', detail: payload.branch })
    const item = products.get(payload.productCode)
    if (!item || (item.kind !== 'SAVINGS' && item.kind !== 'GIRO') || !item.currencies.includes(payload.currency)) {
      return reject('PRODUCT_NOT_ELIGIBLE', { field: 'productCode', detail: `${payload.productCode} ${payload.currency}` })
    }
    return completed(context.user.branch, `Open ${item.name} for ${customer.name}`, () => ({ accountNo: openAccount(context, payload).accountNo }))
  },

  ACCOUNT_RESTRICT: (context, payload) => {
    const account = requireOpenDeposit(context, payload.accountNo)
    return completed(originFor(context), `Set restriction ${payload.restriction} on ${displayAccount(account.accountNo)}`, () => {
      context.work.patch(account, { restriction: payload.restriction })
      return { accountNo: account.accountNo, restriction: payload.restriction }
    })
  },

  ACCOUNT_REACTIVATE: (context, payload) => {
    const account = requireOpenDeposit(context, payload.accountNo)
    if (account.status === 'ACTIVE') reject('VALIDATION_FAILED', { field: 'accountNo', detail: 'the account is already active' })
    return completed(originFor(context), `Reactivate ${displayAccount(account.accountNo)}`, () => {
      const today = context.state.day.businessDate
      context.work.patch(account, { status: 'ACTIVE', lastCustomerTxnOn: today, reactivatedOn: today })
      return { accountNo: account.accountNo }
    })
  },

  ACCOUNT_CLOSE: (context, payload) => {
    const { state } = context
    const account = requireOpenDeposit(context, payload.accountNo)
    checkDebit(account, 'accountNo', true)
    const open = obligation(state, account.accountNo)
    if (open) reject('BALANCE_NOT_ZERO', { field: 'accountNo', detail: open })
    const gross = parseMoney(account.accruedPosted)
    const total = ledger(account) + gross - interestTax(state, gross, account.currency, ledger(account))
    if (payload.payoutAccountNo === undefined && total !== 0n) reject('BALANCE_NOT_ZERO', { field: 'payoutAccountNo', detail: formatMoney(total) })
    const payout = payload.payoutAccountNo === undefined ? null : requirePayoutAccount(state, account, payload.payoutAccountNo)
    return {
      originBranch: originFor(context),
      summary: `Close ${displayAccount(account.accountNo)}, payout ${account.currency} ${formatMoney(total)}`,
      authority: { amount: total, currency: account.currency },
      post: () => ({ journal: closeAccount(context, account, payout), result: { accountNo: account.accountNo, payoutAmount: formatMoney(total) } }),
    }
  },

  HOLD_PLACE: (context, payload) => {
    const { state, work } = context
    const account = requireServedAccount(context, payload.accountNo)
    checkDebit(account, 'accountNo', true)
    const amount = postingAmount(payload.amount, account.currency)
    if (availableBalance(state, account) < amount) reject('INSUFFICIENT_FUNDS', { field: 'amount', detail: account.accountNo })
    return completed(originFor(context), `Hold ${account.currency} ${formatMoney(amount)} on ${displayAccount(account.accountNo)}`, () => {
      const number = state.sequences.hold + 1
      const holdId = `HD${number}`
      work.patch(state.sequences, { hold: number })
      work.put(state.holds, holdId, {
        holdId, accountNo: account.accountNo, amount: formatMoney(amount), reason: payload.reason, status: 'ACTIVE',
        placedBy: context.user.userId, placedAt: context.now(), releasedBy: null, releasedAt: null,
      })
      return { holdId }
    })
  },

  HOLD_RELEASE: (context, payload) => {
    const hold = context.state.holds[payload.holdId]
    if (!hold || hold.status !== 'ACTIVE') return reject('HOLD_NOT_FOUND', { field: 'holdId', detail: payload.holdId })
    requireBranch(context, accountByNo(context.state, hold.accountNo).branch, 'holdId')
    return completed(originFor(context), `Release hold ${hold.holdId}`, () => {
      context.work.patch(hold, { status: 'RELEASED', releasedBy: context.user.userId, releasedAt: context.now() })
      return { holdId: hold.holdId }
    })
  },

  VA_OPEN: (context, payload) => {
    const { state, work } = context
    const account = requireServedAccount(context, payload.accountNo)
    checkCredit(account, 'accountNo')
    requireCurrency(account, BASE_CURRENCY, 'accountNo')
    return completed(originFor(context), `Virtual account ${payload.name} for ${displayAccount(account.accountNo)}`, () => {
      const vaNo = nextNumber(context, `88${account.branch}`, 9)
      work.put(state.virtualAccounts, vaNo, { vaNo, name: payload.name, accountNo: account.accountNo, status: 'ACTIVE' })
      return { vaNo }
    })
  },

  VA_CLOSE: (context, payload) => {
    const item = context.state.virtualAccounts[payload.vaNo]
    if (!item || item.status !== 'ACTIVE') return reject('VA_NOT_FOUND', { field: 'vaNo', detail: payload.vaNo })
    requireBranch(context, accountByNo(context.state, item.accountNo).branch, 'vaNo')
    return completed(originFor(context), `Close virtual account ${item.vaNo}`, () => {
      context.work.patch(item, { status: 'CLOSED' })
      return { vaNo: item.vaNo }
    })
  },
}
