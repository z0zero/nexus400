import { displayAccount, requireAccount, requireCurrency, requireFunds, checkCredit, checkDebit } from '../accounts'
import { BASE_CURRENCY } from '../catalog'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { openException } from '../exceptions'
import { onAccount, onGl, postJournal } from '../journal'
import { checkLimits, recordUsage } from '../limits'
import { type Minor, absolute, formatMoney } from '../money'
import { expectedCash, moveCash, openTillOf } from '../tills'
import type { Till } from '../types'
import { postingAmount } from '../validation'
import { amountText, postRequired, posted } from './shared'

function requireTill(context: CommandContext): Till {
  return openTillOf(context.state, context.user.userId) ?? reject('TILL_NOT_OPEN', { detail: context.user.userId })
}

function closeTill(context: CommandContext, till: Till, counted: Minor): Record<string, unknown> & { journal: ReturnType<typeof postJournal> } {
  const expected = expectedCash(till)
  const difference = counted - expected
  const line = (gl: string, drCr: 'D' | 'C', amount: Minor) => onGl(till.branch, gl, till.currency, drCr, amount)
  const journal = postJournal(context, {
    txnCode: 'TIC',
    originBranch: context.user.branch,
    tillId: till.tillId,
    lines: [
      line('1010', 'D', counted),
      line('5030', 'D', difference < 0n ? -difference : 0n),
      line('1020', 'C', expected),
      line('4040', 'C', difference > 0n ? difference : 0n),
    ],
  })
  context.work.patch(till, { status: 'CLOSED', counted: formatMoney(counted), difference: formatMoney(difference), closedAt: context.now() })
  const exceptionId = difference === 0n ? null : openException(context, {
    type: 'CASH_DIFFERENCE', branch: till.branch, amount: formatMoney(absolute(difference)), currency: till.currency, sourceRef: till.tillId,
    detail: `${difference < 0n ? 'Shortage' : 'Overage'} at till close by ${till.userId}`,
  })
  return { journal, tillId: till.tillId, tillDifference: formatMoney(difference), ...(exceptionId === null ? {} : { exceptionId }) }
}

export const cashHandlers: HandlerTable = {
  TILL_OPEN: (context, payload) => {
    const { state, work, user } = context
    if (openTillOf(state, user.userId)) reject('TILL_ALREADY_OPEN', { detail: user.userId })
    const amount = postingAmount(payload.amount, BASE_CURRENCY)
    return {
      originBranch: user.branch,
      summary: `Open till with ${amountText(amount, BASE_CURRENCY)}`,
      authority: null,
      post: () => {
        const number = state.sequences.till + 1
        const tillId = `TL${number}`
        const journal = postRequired(context, {
          txnCode: 'TIL', originBranch: user.branch, tillId,
          lines: [onGl(user.branch, '1020', BASE_CURRENCY, 'D', amount), onGl(user.branch, '1010', BASE_CURRENCY, 'C', amount)],
        })
        work.patch(state.sequences, { till: number })
        work.put(state.tills, tillId, {
          tillId, userId: user.userId, branch: user.branch, businessDate: state.day.businessDate, currency: BASE_CURRENCY,
          opening: formatMoney(amount), cashIn: '0.00', cashOut: '0.00', counted: null, difference: null, status: 'OPEN', openedAt: context.now(), closedAt: null,
        })
        return posted(journal, { tillId })
      },
    }
  },

  TILL_CLOSE: (context, payload) => {
    const till = requireTill(context)
    const counted = postingAmount(payload.countedAmount, till.currency, 'countedAmount')
    return {
      originBranch: context.user.branch,
      summary: `Close till with ${amountText(counted, till.currency)}`,
      authority: null,
      post: () => {
        const { journal, ...result } = closeTill(context, till, counted)
        return { journal, result }
      },
    }
  },

  CASH_DEPOSIT: (context, payload) => {
    const till = requireTill(context)
    const account = requireAccount(context.state, payload.accountNo)
    checkCredit(account, 'accountNo')
    requireCurrency(account, BASE_CURRENCY, 'accountNo')
    const amount = postingAmount(payload.amount, account.currency)
    return {
      originBranch: context.user.branch,
      summary: `Cash deposit ${amountText(amount, account.currency)} to ${displayAccount(account.accountNo)}`,
      authority: { amount, currency: account.currency },
      post: () => {
        const journal = postRequired(context, {
          txnCode: 'DEP', originBranch: context.user.branch, tillId: till.tillId, narrative: payload.narrative,
          lines: [onGl(till.branch, '1020', account.currency, 'D', amount), onAccount(account, 'C', amount)],
        })
        moveCash(context, till, 'IN', amount)
        return posted(journal, { tillId: till.tillId })
      },
    }
  },

  CASH_WITHDRAWAL: (context, payload) => {
    const till = requireTill(context)
    const account = requireAccount(context.state, payload.accountNo)
    checkDebit(account, 'accountNo')
    requireCurrency(account, BASE_CURRENCY, 'accountNo')
    const amount = postingAmount(payload.amount, account.currency)
    checkLimits(context, account, amount)
    requireFunds(context.state, account, amount)
    if (expectedCash(till) < amount) reject('TILL_INSUFFICIENT_CASH', { field: 'amount', detail: formatMoney(expectedCash(till)) })
    return {
      originBranch: context.user.branch,
      summary: `Cash withdrawal ${amountText(amount, account.currency)} from ${displayAccount(account.accountNo)}`,
      authority: { amount, currency: account.currency },
      post: () => {
        const journal = postRequired(context, {
          txnCode: 'WDL', originBranch: context.user.branch, tillId: till.tillId, narrative: payload.narrative,
          lines: [onAccount(account, 'D', amount), onGl(till.branch, '1020', account.currency, 'C', amount)],
        })
        moveCash(context, till, 'OUT', amount)
        recordUsage(context, account, amount)
        return posted(journal, { tillId: till.tillId })
      },
    }
  },
}
