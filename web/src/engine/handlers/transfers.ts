import { displayAccount, requireAccount, requireCurrency, requireDebitAccount, requireFunds, requirePair, checkCredit } from '../accounts'
import { BASE_CURRENCY, fee } from '../catalog'
import type { CommandContext, HandlerTable, Prepared } from '../context'
import { reject } from '../errors'
import { quoteDeal } from '../fx'
import { type DraftLine, onAccount, onGl } from '../journal'
import { checkLimits, recordUsage } from '../limits'
import { formatMoney, sum } from '../money'
import type { Account } from '../types'
import { postingAmount } from '../validation'
import { amountText, originFor, postRequired, posted } from './shared'

interface Transfer {
  readonly txnCode: string
  readonly feeCode: string | null
  readonly amountText: string
  readonly summary: string
  readonly narrative?: string
  readonly result?: Record<string, unknown>
}

function transfer(context: CommandContext, from: Account, to: Account, about: Transfer): Prepared {
  if (from.currency !== to.currency) reject('CURRENCY_MISMATCH', { field: 'toAccountNo', detail: `${from.currency} to ${to.currency}` })
  const amount = postingAmount(about.amountText, from.currency)
  checkLimits(context, from, amount)
  const charge = about.feeCode === null ? 0n : fee(about.feeCode, from.currency)
  requireFunds(context.state, from, amount + charge)
  const originBranch = originFor(context, from)
  return {
    originBranch,
    summary: `${about.summary} ${amountText(amount, from.currency)} from ${displayAccount(from.accountNo)} to ${displayAccount(to.accountNo)}`,
    authority: { amount, currency: from.currency },
    post: () => {
      const journal = postRequired(context, {
        txnCode: about.txnCode,
        originBranch,
        narrative: about.narrative,
        lines: [
          onAccount(from, 'D', amount),
          onAccount(to, 'C', amount),
          onAccount(from, 'D', charge),
          onGl(from.branch, '4010', from.currency, 'C', charge),
        ],
      })
      recordUsage(context, from, amount)
      return posted(journal, { fee: formatMoney(charge), ...about.result })
    },
  }
}

export const transferHandlers: HandlerTable = {
  TRANSFER_INTERNAL: (context, payload) => {
    const [from, to] = requirePair(context.state, payload.fromAccountNo, payload.toAccountNo)
    return transfer(context, from, to, {
      txnCode: 'TRF', feeCode: 'TRANSFER_INTERNAL', amountText: payload.amount, summary: 'Transfer', narrative: payload.narrative,
    })
  },

  VA_PAYMENT: (context, payload) => {
    const target = context.state.virtualAccounts[payload.vaNo]
    if (!target || target.status !== 'ACTIVE') return reject('VA_NOT_FOUND', { field: 'vaNo', detail: payload.vaNo })
    const [from, to] = requirePair(context.state, payload.fromAccountNo, target.accountNo, 'vaNo')
    return transfer(context, from, to, {
      txnCode: 'VAP', feeCode: null, amountText: payload.amount, summary: `Virtual account payment ${target.vaNo}`,
      narrative: `Virtual account ${target.vaNo} ${target.name}`, result: { vaNo: target.vaNo },
    })
  },

  PAYROLL_BATCH: (context, payload) => {
    const { state } = context
    const from = requireDebitAccount(state, payload.fromAccountNo)
    const credits = payload.lines.map((line, index) => {
      const field = `lines[${index}].accountNo`
      const to = requireAccount(state, line.accountNo, field)
      if (to.accountNo === from.accountNo) reject('SAME_ACCOUNT', { field })
      checkCredit(to, field)
      requireCurrency(to, from.currency, field)
      return { to, amount: postingAmount(line.amount, from.currency, `lines[${index}].amount`) }
    })
    const total = sum(credits.map((credit) => credit.amount))
    const charge = fee('PAYROLL_LINE', from.currency) * BigInt(credits.length)
    requireFunds(state, from, total + charge)
    const originBranch = originFor(context, from)
    return {
      originBranch,
      summary: `Payroll ${payload.batchName}, ${credits.length} lines, ${amountText(total, from.currency)}`,
      authority: { amount: total, currency: from.currency },
      post: () => {
        const lines: DraftLine[] = [
          onAccount(from, 'D', total),
          ...credits.map((credit) => onAccount(credit.to, 'C', credit.amount)),
          onAccount(from, 'D', charge),
          onGl(from.branch, '4010', from.currency, 'C', charge),
        ]
        const journal = postRequired(context, { txnCode: 'PAY', originBranch, narrative: `Payroll ${payload.batchName}`, lines })
        recordUsage(context, from, total)
        return posted(journal, { lineCount: credits.length, total: formatMoney(total), fee: formatMoney(charge) })
      },
    }
  },

  FX_DEAL: (context, payload) => {
    const { state } = context
    const [from, to] = requirePair(state, payload.fromAccountNo, payload.toAccountNo)
    const selling = from.currency !== BASE_CURRENCY
    if (selling === (to.currency !== BASE_CURRENCY)) reject('FX_PAIR_UNSUPPORTED', { field: 'toAccountNo', detail: `${from.currency} to ${to.currency}` })
    const currency = selling ? from.currency : to.currency
    const foreign = postingAmount(payload.foreignAmount, currency, 'foreignAmount')
    const quote = quoteDeal(state, currency, selling, foreign)
    requireFunds(state, from, selling ? foreign : quote.idr, 'foreignAmount')
    const originBranch = originFor(context, from)
    const branch = from.branch
    return {
      originBranch,
      summary: `Customer ${selling ? 'sells' : 'buys'} ${amountText(foreign, currency)} at ${quote.rate} for ${amountText(quote.idr, BASE_CURRENCY)}`,
      authority: { amount: quote.idr, currency: BASE_CURRENCY },
      post: () => {
        const lines = selling
          ? [onAccount(from, 'D', foreign), onGl(branch, '1300', currency, 'C', foreign), onGl(branch, '1310', BASE_CURRENCY, 'D', quote.idr), onAccount(to, 'C', quote.idr)]
          : [onAccount(from, 'D', quote.idr), onGl(branch, '1310', BASE_CURRENCY, 'C', quote.idr), onGl(branch, '1300', currency, 'D', foreign), onAccount(to, 'C', foreign)]
        const journal = postRequired(context, { txnCode: 'FXD', originBranch, lines, narrative: `Customer ${selling ? 'sells' : 'buys'} ${currency} at ${quote.rate}` })
        return posted(journal, { rate: quote.rate, rateDate: quote.rateDate, idrAmount: formatMoney(quote.idr) })
      },
    }
  },
}
