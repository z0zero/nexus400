/** Outgoing and incoming synthetic rails, orders in doubt and suspense. */
import { checkCredit, displayAccount, isTransactional, requireAccount, requireCreditAccount, requireCurrency, requireDebitAccount, requireFunds } from '../accounts'
import { BASE_CURRENCY, HEAD_OFFICE, rail } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { EngineError, reject } from '../errors'
import { openException, resolveExceptions } from '../exceptions'
import { findJournal, onAccount, onGl } from '../journal'
import { checkLimits, recordUsage } from '../limits'
import { type Minor, formatMoney, parseMoney } from '../money'
import type { Account, EngineState, Journal, PaymentOrder } from '../types'
import { postingAmount } from '../validation'
import { requireRailRange } from './payments'
import { postReversal } from './reversal'
import { amountText, originFor, postRequired, posted } from './shared'

type Outcome = 'SETTLED' | 'REJECTED'

function orderById(state: EngineState, orderId: string): PaymentOrder {
  return state.orders[orderId] ?? reject('ORDER_NOT_FOUND', { field: 'orderId', detail: orderId })
}

/** Settles the order against the rail or reverses the outgoing journal. */
function finishOrder(context: CommandContext, orderId: string, outcome: Outcome, originBranch: string, message: string): Journal {
  const order = orderById(context.state, orderId)
  const original = findJournal(context.state, order.reference)
  if (!original) throw new RangeError(`Order ${orderId} has no outgoing journal`)
  const amount = parseMoney(order.amount)
  const journal = outcome === 'SETTLED'
    ? postRequired(context, {
        txnCode: 'EXS', originBranch, narrative: `Settlement of ${orderId}`,
        lines: [onGl(HEAD_OFFICE, '2310', BASE_CURRENCY, 'D', amount), onGl(HEAD_OFFICE, rail(order.rail).settlementGl, BASE_CURRENCY, 'C', amount)],
      })
    : postReversal(context, original, originBranch, `Rejected by rail: ${orderId}`)
  context.work.patch(order, { status: outcome, settlementReference: journal.reference, resolvedAt: context.now(), adapterMessage: message })
  return journal
}

function leaveInDoubt(context: CommandContext, order: PaymentOrder, message: string): string {
  context.work.patch(order, { status: 'IN_DOUBT', adapterMessage: message })
  return openException(context, {
    type: 'RAIL_TIMEOUT', branch: HEAD_OFFICE, amount: order.amount, currency: BASE_CURRENCY, sourceRef: order.orderId,
    detail: `${rail(order.rail).name} did not confirm ${order.orderId}`,
  })
}

/** Synthetic adapter: 999 is rejected, 888 times out, any other destination is accepted. */
function deliver(context: CommandContext, orderId: string, originBranch: string): Record<string, unknown> {
  const order = orderById(context.state, orderId)
  let exceptionId: string | null = null
  try {
    context.fault('AFTER_OUTGOING_COMMIT')
    if (order.toAccountNo.endsWith('888')) exceptionId = leaveInDoubt(context, order, 'No answer before the timeout')
    else if (order.toAccountNo.endsWith('999')) finishOrder(context, orderId, 'REJECTED', originBranch, 'Rejected by the destination bank')
    else finishOrder(context, orderId, 'SETTLED', originBranch, 'Accepted')
  } catch (error) {
    if (!(error instanceof EngineError) || error.symbol !== 'FAULT_INJECTED') throw error
    // The outgoing journal is already committed. A lost answer is a doubt, never a silent failure.
    exceptionId = leaveInDoubt(context, order, 'The answer was lost after the outgoing journal was committed')
  }
  return { orderStatus: orderById(context.state, orderId).status, ...(exceptionId === null ? {} : { exceptionId }) }
}

function createOrder(context: CommandContext, order: Pick<PaymentOrder, 'rail' | 'accountNo' | 'toBank' | 'toAccountNo' | 'beneficiaryName' | 'amount' | 'fee' | 'reference'>): string {
  const number = context.state.sequences.order + 1
  const orderId = `PO${number}`
  context.work.patch(context.state.sequences, { order: number })
  context.work.put(context.state.orders, orderId, {
    ...order, orderId, status: 'SENT', settlementReference: null, businessDate: context.state.day.businessDate,
    createdAt: context.now(), resolvedAt: null, adapterMessage: null,
  })
  return orderId
}

/** The account to credit, or the error symbol that sends the money to suspense. */
function incomingTarget(state: EngineState, accountNo: string): { account: Account } | { reason: string } {
  try {
    const account = requireAccount(state, accountNo)
    if (!isTransactional(account)) reject('PRODUCT_NOT_ELIGIBLE')
    requireCurrency(account, BASE_CURRENCY)
    checkCredit(account)
    return { account }
  } catch (error) {
    if (error instanceof EngineError) return { reason: error.symbol }
    throw error
  }
}

function creditIncoming(context: CommandContext, account: Account, settlementGl: string, amount: Minor, narrative: string): Journal {
  return postRequired(context, {
    txnCode: 'EXI', originBranch: originFor(context), narrative,
    lines: [onGl(HEAD_OFFICE, settlementGl, BASE_CURRENCY, 'D', amount), onAccount(account, 'C', amount)],
  })
}

export const railHandlers: HandlerTable = {
  EXTERNAL_TRANSFER: (context, payload) => {
    const from = requireDebitAccount(context.state, payload.fromAccountNo)
    requireCurrency(from, BASE_CURRENCY)
    const amount = postingAmount(payload.amount, BASE_CURRENCY)
    requireRailRange(payload.rail, amount)
    checkLimits(context, from, amount)
    const charge = rail(payload.rail).fee
    requireFunds(context.state, from, amount + charge)
    const originBranch = originFor(context, from)
    return {
      originBranch,
      summary: `${rail(payload.rail).name} ${amountText(amount, BASE_CURRENCY)} from ${displayAccount(from.accountNo)} to ${payload.toBank} ${payload.toAccountNo}`,
      authority: { amount, currency: BASE_CURRENCY },
      post: () => {
        const journal = postRequired(context, {
          txnCode: 'EXO', originBranch, narrative: `${rail(payload.rail).name} to ${payload.toBank} ${payload.toAccountNo} ${payload.beneficiaryName}`,
          lines: [
            onAccount(from, 'D', amount),
            onGl(HEAD_OFFICE, '2310', BASE_CURRENCY, 'C', amount),
            onAccount(from, 'D', charge),
            onGl(from.branch, '4010', BASE_CURRENCY, 'C', charge),
          ],
        })
        recordUsage(context, from, amount)
        const { toBank, toAccountNo, beneficiaryName } = payload
        const orderId = createOrder(context, {
          rail: payload.rail, accountNo: from.accountNo, toBank, toAccountNo, beneficiaryName, amount: formatMoney(amount), fee: formatMoney(charge), reference: journal.reference,
        })
        return { journal, result: { orderId, orderStatus: 'SENT', fee: formatMoney(charge) }, afterCommit: () => deliver(context, orderId, originBranch) }
      },
    }
  },

  ORDER_RESOLVE: (context, payload) => {
    const order = orderById(context.state, payload.orderId)
    if (order.status !== 'IN_DOUBT') reject('ORDER_NOT_IN_DOUBT', { field: 'orderId', detail: order.status })
    const originBranch = originFor(context)
    return {
      originBranch,
      summary: `Resolve ${order.orderId} as ${payload.outcome}`,
      authority: null,
      post: () => {
        const journal = finishOrder(context, order.orderId, payload.outcome, originBranch, `Resolved by ${context.user.userId} as ${payload.outcome}`)
        resolveExceptions(context, 'RAIL_TIMEOUT', order.orderId, `Order resolved as ${payload.outcome}`)
        return posted(journal, { orderId: order.orderId, orderStatus: payload.outcome })
      },
    }
  },

  INCOMING_CREDIT: (context, payload) => {
    const { state, work } = context
    const amount = postingAmount(payload.amount, BASE_CURRENCY)
    const target = incomingTarget(state, payload.toAccountNo)
    const { settlementGl, name } = rail(payload.rail)
    const narrative = `${name} from ${payload.senderBank} ${payload.senderName}`
    return {
      originBranch: originFor(context),
      summary: `Incoming ${name} ${amountText(amount, BASE_CURRENCY)} for ${payload.toAccountNo}`,
      authority: null,
      post: () => {
        if ('account' in target) return posted(creditIncoming(context, target.account, settlementGl, amount, narrative), { creditedAccountNo: target.account.accountNo })
        const journal = postRequired(context, {
          txnCode: 'SUS', originBranch: originFor(context), narrative,
          lines: [onGl(HEAD_OFFICE, settlementGl, BASE_CURRENCY, 'D', amount), onGl(HEAD_OFFICE, '2300', BASE_CURRENCY, 'C', amount)],
        })
        const number = state.sequences.suspense + 1
        const suspenseId = `SU${number}`
        work.patch(state.sequences, { suspense: number })
        work.put(state.suspense, suspenseId, {
          suspenseId, rail: payload.rail, toAccountNo: payload.toAccountNo, amount: formatMoney(amount), currency: BASE_CURRENCY, reason: target.reason,
          senderBank: payload.senderBank, senderName: payload.senderName, status: 'OPEN', reference: journal.reference, resolutionReference: null,
          businessDate: state.day.businessDate, createdAt: context.now(), resolvedAt: null,
        })
        return posted(journal, { suspenseId, reason: target.reason })
      },
    }
  },

  SUSPENSE_RESOLVE: (context, payload) => {
    const item = context.state.suspense[payload.suspenseId]
    if (!item || item.status !== 'OPEN') return reject('SUSPENSE_NOT_OPEN', { field: 'suspenseId', detail: payload.suspenseId })
    const crediting = payload.action === 'CREDIT_ACCOUNT'
    if (crediting && payload.accountNo === undefined) reject('VALIDATION_FAILED', { field: 'accountNo', detail: 'is required for CREDIT_ACCOUNT' })
    const account = crediting ? requireCreditAccount(context.state, payload.accountNo ?? '', 'accountNo') : null
    if (account) requireCurrency(account, BASE_CURRENCY, 'accountNo')
    const originBranch = originFor(context)
    const amount = parseMoney(item.amount)
    return {
      originBranch,
      summary: `${account ? `Credit ${displayAccount(account.accountNo)} with` : 'Return'} suspense ${item.suspenseId} ${amountText(amount, item.currency)}`,
      authority: null,
      post: () => {
        const journal = postRequired(context, {
          txnCode: 'SUR', originBranch, narrative: `Suspense ${item.suspenseId} ${account ? 'credited' : 'returned'}`,
          lines: [
            onGl(HEAD_OFFICE, '2300', item.currency, 'D', amount),
            account ? onAccount(account, 'C', amount) : onGl(HEAD_OFFICE, rail(item.rail).settlementGl, item.currency, 'C', amount),
          ],
        })
        context.work.patch(item, { status: 'RESOLVED', resolutionReference: journal.reference, resolvedAt: context.now() })
        return posted(journal, { suspenseId: item.suspenseId })
      },
    }
  },
}
