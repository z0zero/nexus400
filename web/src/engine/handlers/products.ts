/** Term deposit and loan operations. */
import { checkCredit, displayAccount, openAccount, requireAccount, requireCurrency, requireDebitAccount, requireFunds } from '../accounts'
import { BASE_CURRENCY, postingScale, products } from '../catalog'
import { addMonths } from '../calendar'
import type { CommandContext, HandlerTable } from '../context'
import { reject } from '../errors'
import { onAccount, onGl } from '../journal'
import { collectInstalment, collectionAmount, oldestDue, payOffLoan } from '../loans'
import { formatMoney, parseMoney, parseRate } from '../money'
import { percentOf } from '../rules/interest'
import { instalmentPlan, payoffQuote } from '../rules/loans'
import { breakDeposit } from '../term-deposits'
import type { Account, Loan, TermDeposit } from '../types'
import { postingAmount } from '../validation'
import { amountText, completed, isBranchScoped, originFor, postRequired, posted, requireBranch } from './shared'

function requireActiveLoan(context: CommandContext, accountNo: string): Loan {
  requireAccount(context.state, accountNo, 'loanAccountNo')
  const loan = context.state.loans[accountNo]
  if (!loan || loan.status !== 'ACTIVE') return reject('LOAN_NOT_ACTIVE', { field: 'loanAccountNo', detail: accountNo })
  return loan
}

function requireActiveDeposit(context: CommandContext, accountNo: string): { account: Account; deposit: TermDeposit } {
  const account = requireAccount(context.state, accountNo)
  requireBranch(context, account.branch, 'accountNo')
  const deposit = context.state.termDeposits[account.accountNo]
  return deposit?.status === 'ACTIVE' ? { account, deposit } : reject('TD_NOT_ACTIVE', { field: 'accountNo', detail: accountNo })
}

export const productHandlers: HandlerTable = {
  TD_OPEN: (context, payload) => {
    const { state, work } = context
    const from = requireDebitAccount(state, payload.fromAccountNo)
    const item = products.get(payload.productCode)
    if (!item || item.kind !== 'TERM_DEPOSIT') return reject('PRODUCT_NOT_ELIGIBLE', { field: 'productCode', detail: payload.productCode })
    requireCurrency(from, BASE_CURRENCY)
    const amount = postingAmount(payload.amount, BASE_CURRENCY)
    if (amount < parseMoney(item.minPlacement ?? '0.00')) reject('AMOUNT_INVALID', { field: 'amount', detail: `Minimum placement ${item.minPlacement}` })
    requireFunds(state, from, amount)
    const originBranch = originFor(context, from)
    return {
      originBranch,
      summary: `${item.name} ${amountText(amount, BASE_CURRENCY)} from ${displayAccount(from.accountNo)}, ${payload.instruction}`,
      authority: { amount, currency: BASE_CURRENCY },
      post: () => {
        const account = openAccount(context, { cifNo: from.cifNo, branch: from.branch, productCode: item.code, currency: BASE_CURRENCY })
        const journal = postRequired(context, { txnCode: 'TDO', originBranch, lines: [onAccount(from, 'D', amount), onAccount(account, 'C', amount)] })
        const startDate = state.day.businessDate
        const termMonths = item.termMonths ?? 0
        const maturityDate = addMonths(startDate, termMonths)
        work.put(state.termDeposits, account.accountNo, {
          accountNo: account.accountNo, linkedAccountNo: from.accountNo, principal: formatMoney(amount), rate: item.rate ?? '0.000000',
          termMonths, startDate, maturityDate, instruction: payload.instruction, status: 'ACTIVE', rolloverCount: 0,
        })
        return posted(journal, { accountNo: account.accountNo, maturityDate, rate: item.rate })
      },
    }
  },

  TD_BREAK: (context, payload) => {
    const { account, deposit } = requireActiveDeposit(context, payload.accountNo)
    const originBranch = originFor(context)
    return {
      originBranch,
      summary: `Early break of ${displayAccount(account.accountNo)}, principal ${amountText(parseMoney(account.ledgerBalance), account.currency)}`,
      authority: null,
      post: () => {
        const forfeited = account.accruedPosted
        return { journal: breakDeposit(context, deposit, originBranch), result: { accountNo: account.accountNo, forfeitedInterest: forfeited } }
      },
    }
  },

  TD_INSTRUCTION: (context, payload) => {
    const { account, deposit } = requireActiveDeposit(context, payload.accountNo)
    return completed(originFor(context), `Maturity instruction ${payload.instruction} for ${displayAccount(account.accountNo)}`, () => {
      context.work.patch(deposit, { instruction: payload.instruction })
      return { accountNo: account.accountNo, instruction: payload.instruction }
    })
  },

  LOAN_ORIGINATE: (context, payload) => {
    const { state, work, user } = context
    const customer = state.customers[payload.cifNo] ?? reject('CUSTOMER_NOT_FOUND', { field: 'cifNo', detail: payload.cifNo })
    if (customer.status !== 'ACTIVE') reject('CUSTOMER_INACTIVE', { field: 'cifNo', detail: payload.cifNo })
    const item = products.get(payload.productCode)
    if (!item || item.kind !== 'LOAN') return reject('PRODUCT_NOT_ELIGIBLE', { field: 'productCode', detail: payload.productCode })
    const settlement = requireAccount(state, payload.settlementAccountNo, 'settlementAccountNo')
    if (settlement.cifNo !== customer.cifNo) reject('PRODUCT_NOT_ELIGIBLE', { field: 'settlementAccountNo', detail: 'the account belongs to another customer' })
    checkCredit(settlement, 'settlementAccountNo')
    // Instalments are collected from this account, so it must allow debits as well.
    if (settlement.restriction === 'DEBIT') reject('ACCOUNT_RESTRICTED', { field: 'settlementAccountNo', detail: settlement.accountNo })
    requireCurrency(settlement, BASE_CURRENCY, 'settlementAccountNo')
    const principal = postingAmount(payload.principal, BASE_CURRENCY, 'principal')
    if (principal < parseMoney(item.minPrincipal ?? '0.00') || principal > parseMoney(item.maxPrincipal ?? '0.00')) reject('LOAN_TERMS_INVALID', { field: 'principal' })
    if (payload.termMonths < (item.minTermMonths ?? 1) || payload.termMonths > (item.maxTermMonths ?? 0)) reject('LOAN_TERMS_INVALID', { field: 'termMonths' })
    if (isBranchScoped(user) && settlement.branch !== user.branch) reject('BRANCH_SCOPE', { field: 'settlementAccountNo', detail: settlement.branch })
    const originBranch = originFor(context)
    return {
      originBranch,
      summary: `${item.name} ${amountText(principal, BASE_CURRENCY)} for ${customer.name}, ${payload.termMonths} months`,
      authority: { amount: principal, currency: BASE_CURRENCY },
      post: () => {
        const charge = percentOf(principal, parseRate(item.provisionFeeRate ?? '0'), postingScale(BASE_CURRENCY))
        const startDate = state.day.businessDate
        const plan = instalmentPlan(principal, parseRate(item.rate ?? '0'), payload.termMonths, startDate)
        const account = openAccount(context, { cifNo: customer.cifNo, branch: settlement.branch, productCode: item.code, currency: BASE_CURRENCY })
        const journal = postRequired(context, {
          txnCode: 'LND', originBranch,
          lines: [
            onAccount(account, 'D', principal),
            onAccount(settlement, 'C', principal),
            onAccount(settlement, 'D', charge),
            onGl(settlement.branch, '4010', BASE_CURRENCY, 'C', charge),
          ],
        })
        work.put(state.loans, account.accountNo, {
          accountNo: account.accountNo, settlementAccountNo: settlement.accountNo, principal: formatMoney(principal), rate: item.rate ?? '0.000000',
          penaltyRate: item.penaltyRate ?? '0.000000', termMonths: payload.termMonths, startDate, payment: formatMoney(plan.payment), status: 'ACTIVE', instalments: plan.instalments,
        })
        return posted(journal, { accountNo: account.accountNo, payment: formatMoney(plan.payment), provisionFee: formatMoney(charge) })
      },
    }
  },

  LOAN_REPAY: (context, payload) => {
    const loan = requireActiveLoan(context, payload.loanAccountNo)
    const instalment = oldestDue(loan) ?? reject('NO_INSTALMENT_DUE', { field: 'loanAccountNo', detail: loan.accountNo })
    const from = requireDebitAccount(context.state, payload.fromAccountNo)
    requireCurrency(from, BASE_CURRENCY)
    const due = collectionAmount(loan, instalment, context.state.day.businessDate)
    requireFunds(context.state, from, due.total, 'fromAccountNo')
    const originBranch = originFor(context, from)
    return {
      originBranch,
      summary: `Instalment ${instalment.number} of ${displayAccount(loan.accountNo)} ${amountText(due.total, BASE_CURRENCY)}`,
      authority: { amount: due.total, currency: BASE_CURRENCY },
      post: () => posted(collectInstalment(context, loan, instalment, from, originBranch), {
        instalment: instalment.number, principal: formatMoney(due.principal), interest: formatMoney(due.interest), penalty: formatMoney(due.penalty), total: formatMoney(due.total),
      }),
    }
  },

  LOAN_PAYOFF: (context, payload) => {
    const loan = requireActiveLoan(context, payload.loanAccountNo)
    const from = requireDebitAccount(context.state, payload.fromAccountNo)
    requireCurrency(from, BASE_CURRENCY)
    const quote = payoffQuote(loan, requireAccount(context.state, loan.accountNo), context.state.day.businessDate)
    requireFunds(context.state, from, quote.total, 'fromAccountNo')
    const originBranch = originFor(context, from)
    return {
      originBranch,
      summary: `Payoff of ${displayAccount(loan.accountNo)} ${amountText(quote.total, BASE_CURRENCY)}`,
      authority: { amount: quote.total, currency: BASE_CURRENCY },
      post: () => posted(payOffLoan(context, loan, from, originBranch), {
        principal: formatMoney(quote.principal), interestDue: formatMoney(quote.interestDue), accruedInterest: formatMoney(quote.accruedInterest), penalty: formatMoney(quote.penalty), total: formatMoney(quote.total),
      }),
    }
  },
}
