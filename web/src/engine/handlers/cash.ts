import { displayAccount, requireAccount, requireCurrency, requireFunds, checkCredit, checkDebit } from '../accounts'
import { BASE_CURRENCY, roles, tillDifferenceAuthority } from '../catalog'
import type { CommandContext, Effect, HandlerTable } from '../context'
import { reject } from '../errors'
import { openException } from '../exceptions'
import { onAccount, onGl, postJournal } from '../journal'
import { checkLimits, recordUsage } from '../limits'
import { type Minor, absolute, formatMoney } from '../money'
import { recordOf } from '../state'
import { differencesOfDay, expectedCash, moveCash, openTillOf } from '../tills'
import type { Till } from '../types'
import { postingAmount } from '../validation'
import { requireVaultCash } from '../vault'
import { amountText, postRequired, posted, requireBranch } from './shared'

/** The till of an approved request, or the one its user has open now. Without a teller in the request no field is to blame. */
function requireTill({ state, user, tillId }: CommandContext, tellerId?: string): Till {
  const owner = tellerId ?? user.userId
  const till = tillId === null ? openTillOf(state, owner) : recordOf(state.tills, tillId)
  return till?.status === 'OPEN' ? till : reject('TILL_NOT_OPEN', { detail: owner, ...(tellerId === undefined ? {} : { field: 'tellerId' }) })
}

/** The user's own till, or with the permission to supervise the till of a colleague in the branch. */
function requireTillToClose(context: CommandContext, tellerId?: string): Till {
  const ofColleague = tellerId !== undefined && tellerId !== context.user.userId
  if (ofColleague && !roles.get(context.user.role)?.permissions.includes('till:supervise')) reject('FORBIDDEN', { field: 'tellerId', detail: 'till:supervise' })
  const till = requireTill(context, tellerId)
  requireBranch(context, till.branch, 'tellerId')
  return till
}

function closeTill(context: CommandContext, till: Till, counted: Minor): Effect {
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
  context.work.patch(till, { status: 'CLOSED', counted: formatMoney(counted), difference: formatMoney(difference), closedAt: context.now(), closedBy: context.user.userId })
  const exceptionId = journal === null || difference === 0n ? null : openException(context, {
    type: 'CASH_DIFFERENCE', branch: till.branch, amount: formatMoney(absolute(difference)), currency: till.currency, sourceRef: journal.reference,
    detail: `${difference < 0n ? 'Shortage' : 'Overage'} at till close by ${till.userId}`,
  })
  return { journal, result: { tillDifference: formatMoney(difference), ...(exceptionId === null ? {} : { exceptionId }) } }
}

export const cashHandlers: HandlerTable = {
  TILL_OPEN: (context, payload) => {
    const { state, work, user } = context
    if (openTillOf(state, user.userId)) reject('TILL_ALREADY_OPEN', { detail: user.userId })
    const amount = postingAmount(payload.amount, BASE_CURRENCY)
    const lines = [onGl(user.branch, '1020', BASE_CURRENCY, 'D', amount), onGl(user.branch, '1010', BASE_CURRENCY, 'C', amount)]
    requireVaultCash(state, lines, 'amount')
    return {
      originBranch: user.branch,
      summary: `Open till with ${amountText(amount, BASE_CURRENCY)}`,
      authority: { amount, currency: BASE_CURRENCY },
      post: () => {
        const number = state.sequences.till + 1
        const tillId = `TL${number}`
        const journal = postRequired(context, { txnCode: 'TIL', originBranch: user.branch, tillId, lines })
        work.patch(state.sequences, { till: number })
        work.put(state.tills, tillId, {
          tillId, userId: user.userId, branch: user.branch, businessDate: state.day.businessDate, currency: BASE_CURRENCY,
          opening: formatMoney(amount), cashIn: '0.00', cashOut: '0.00', counted: null, difference: null, status: 'OPEN', openedAt: context.now(), closedAt: null, closedBy: null,
        })
        return posted(journal)
      },
    }
  },

  TILL_CLOSE: (context, payload) => {
    const till = requireTillToClose(context, payload.tellerId)
    const counted = postingAmount(payload.countedAmount, till.currency, 'countedAmount')
    const difference = absolute(counted - expectedCash(till))
    const forColleague = till.userId !== context.user.userId
    return {
      originBranch: context.user.branch,
      tillId: till.tillId,
      summary: `Close till of ${till.userId} with ${amountText(counted, till.currency)}`,
      authority: { amount: difference, currency: till.currency },
      // Several small differences on one day count together, so closing in parts hides nothing.
      needsSecondPerson: difference !== 0n && (forColleague || differencesOfDay(context.state, till.userId) + difference > tillDifferenceAuthority(context.user.role)),
      post: () => closeTill(context, till, counted),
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
      tillId: till.tillId,
      summary: `Cash deposit ${amountText(amount, account.currency)} to ${displayAccount(account.accountNo)}`,
      authority: { amount, currency: account.currency },
      post: () => {
        const journal = postRequired(context, {
          txnCode: 'DEP', originBranch: context.user.branch, tillId: till.tillId, narrative: payload.narrative,
          lines: [onGl(till.branch, '1020', account.currency, 'D', amount), onAccount(account, 'C', amount)],
        })
        moveCash(context, till, 'IN', amount)
        return posted(journal)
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
      tillId: till.tillId,
      summary: `Cash withdrawal ${amountText(amount, account.currency)} from ${displayAccount(account.accountNo)}`,
      authority: { amount, currency: account.currency },
      post: () => {
        const journal = postRequired(context, {
          txnCode: 'WDL', originBranch: context.user.branch, tillId: till.tillId, narrative: payload.narrative,
          lines: [onAccount(account, 'D', amount), onGl(till.branch, '1020', account.currency, 'C', amount)],
        })
        moveCash(context, till, 'OUT', amount)
        recordUsage(context, account, amount)
        return posted(journal)
      },
    }
  },
}
