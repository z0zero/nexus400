/** Loan collection shared by repayment, payoff and the batch direct debit. */
import { accountByNo, ledger } from './accounts'
import { BASE_CURRENCY } from './catalog'
import type { CommandContext } from './context'
import { onAccount, onGl } from './journal'
import { postRequired } from './handlers/shared'
import { type Minor, formatMoney, parseMoney } from './money'
import { payoffQuote, penaltyFor } from './rules/loans'
import type { Account, Instalment, Journal, Loan } from './types'

export function collectionAmount(loan: Loan, instalment: Instalment, businessDate: string): { principal: Minor; interest: Minor; penalty: Minor; total: Minor } {
  const principal = parseMoney(instalment.principal)
  const interest = parseMoney(instalment.interest)
  const penalty = penaltyFor(loan, instalment, businessDate)
  return { principal, interest, penalty, total: principal + interest + penalty }
}

export function oldestDue(loan: Loan): Instalment | null {
  return loan.instalments.find((instalment) => instalment.status === 'DUE') ?? null
}

/** A loan with nothing outstanding closes together with its account. */
function closeWhenSettled(context: CommandContext, loan: Loan): void {
  const account = accountByNo(context.state, loan.accountNo)
  if (ledger(account) !== 0n) return
  context.work.patch(loan, { status: 'PAID_OFF' })
  context.work.patch(account, { status: 'CLOSED', closedOn: context.state.day.businessDate })
}

export function collectInstalment(context: CommandContext, loan: Loan, instalment: Instalment, from: Account, originBranch: string): Journal {
  const today = context.state.day.businessDate
  const account = accountByNo(context.state, loan.accountNo)
  const due = collectionAmount(loan, instalment, today)
  const journal = postRequired(context, {
    txnCode: 'LNR', originBranch, narrative: `Instalment ${instalment.number} of ${loan.accountNo}`,
    lines: [
      onAccount(from, 'D', due.total),
      onGl(account.branch, '1210', BASE_CURRENCY, 'C', due.interest),
      onAccount(account, 'C', due.principal),
      onGl(account.branch, '4030', BASE_CURRENCY, 'C', due.penalty),
    ],
  })
  context.work.patch(loan, {
    instalments: loan.instalments.map((item) =>
      item.number === instalment.number ? { ...item, status: 'PAID', penalty: formatMoney(due.penalty), paidOn: today, paidReference: journal.reference } : item),
  })
  closeWhenSettled(context, loan)
  return journal
}

export function payOffLoan(context: CommandContext, loan: Loan, from: Account, originBranch: string): Journal {
  const today = context.state.day.businessDate
  const account = accountByNo(context.state, loan.accountNo)
  const quote = payoffQuote(loan, account, today)
  const journal = postRequired(context, {
    txnCode: 'LNO', originBranch, narrative: `Payoff of ${loan.accountNo}`,
    lines: [
      onAccount(from, 'D', quote.total),
      onAccount(account, 'C', quote.principal),
      onGl(account.branch, '1210', BASE_CURRENCY, 'C', quote.interestDue),
      onGl(account.branch, '4020', BASE_CURRENCY, 'C', quote.accruedInterest),
      onGl(account.branch, '4030', BASE_CURRENCY, 'C', quote.penalty),
    ],
  })
  context.work.patch(loan, {
    instalments: loan.instalments.map((item) => {
      if (item.status === 'SCHEDULED') return { ...item, status: 'CANCELLED' }
      if (item.status !== 'DUE') return item
      return { ...item, status: 'PAID', penalty: formatMoney(penaltyFor(loan, item, today)), paidOn: today, paidReference: journal.reference }
    }),
  })
  closeWhenSettled(context, loan)
  return journal
}
