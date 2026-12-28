import { displayAccount, requireAccount, requireCurrency, requireDebitAccount, requireFunds } from '../accounts'
import { BASE_CURRENCY, fee, rail } from '../catalog'
import type { CommandContext, HandlerTable, Prepared } from '../context'
import { reject } from '../errors'
import { onAccount, onGl } from '../journal'
import { checkLimits, recordUsage } from '../limits'
import { type Minor, formatMoney } from '../money'
import type { Account } from '../types'
import { postingAmount } from '../validation'
import { amountText, originFor, postRequired, posted } from './shared'

interface Payment {
  readonly txnCode: string
  readonly settlementGl: string
  readonly charge: Minor
  readonly summary: string
  readonly narrative: string
  readonly needsAuthority: boolean
  readonly result: Record<string, unknown>
}

/** D from amount, C settlement GL, D from fee, C 4010 fee. */
function pay(context: CommandContext, from: Account, amount: Minor, about: Payment): Prepared {
  checkLimits(context, from, amount)
  requireFunds(context.state, from, amount + about.charge)
  const originBranch = originFor(context, from)
  const { branch, currency } = from
  return {
    originBranch,
    summary: `${about.summary} ${amountText(amount, currency)} from ${displayAccount(from.accountNo)}`,
    authority: about.needsAuthority ? { amount, currency } : null,
    post: () => {
      const journal = postRequired(context, {
        txnCode: about.txnCode,
        originBranch,
        narrative: about.narrative,
        lines: [
          onAccount(from, 'D', amount),
          onGl(branch, about.settlementGl, currency, 'C', amount),
          onAccount(from, 'D', about.charge),
          onGl(branch, '4010', currency, 'C', about.charge),
        ],
      })
      recordUsage(context, from, amount)
      return posted(journal, { fee: formatMoney(about.charge), ...about.result })
    },
  }
}

export function requireRailRange(code: Parameters<typeof rail>[0], amount: Minor): void {
  const { min, max } = rail(code)
  if (amount < min || amount > max) reject('RAIL_AMOUNT_RANGE', { field: 'amount', detail: `${formatMoney(min)} to ${formatMoney(max)}` })
}

export const paymentHandlers: HandlerTable = {
  ATM_WITHDRAWAL: (context, payload) => {
    const account = requireAccount(context.state, payload.accountNo)
    const from = requireDebitAccount(context.state, account.accountNo, 'accountNo')
    requireCurrency(from, BASE_CURRENCY, 'accountNo')
    return pay(context, from, postingAmount(payload.amount, BASE_CURRENCY), {
      txnCode: 'ATM', settlementGl: '1030', charge: fee('ATM_WITHDRAWAL', BASE_CURRENCY), summary: `ATM withdrawal at ${payload.terminalId}`,
      narrative: `ATM ${payload.terminalId}`, needsAuthority: false, result: { terminalId: payload.terminalId },
    })
  },

  BILL_PAYMENT: (context, payload) => {
    const biller = context.state.billers[payload.billerCode] ?? reject('BILLER_NOT_FOUND', { field: 'billerCode', detail: payload.billerCode })
    const from = requireDebitAccount(context.state, payload.fromAccountNo)
    requireCurrency(from, BASE_CURRENCY)
    return pay(context, from, postingAmount(payload.amount, BASE_CURRENCY), {
      txnCode: 'BIL', settlementGl: '2400', charge: fee('BILL_PAYMENT', BASE_CURRENCY), summary: `Bill payment to ${biller.name}`,
      narrative: `${biller.billerCode} ${payload.billReference}`, needsAuthority: true, result: { billerCode: biller.billerCode, billReference: payload.billReference },
    })
  },

  QRIS_PAYMENT: (context, payload) => {
    const merchant = context.state.merchants[payload.merchantId] ?? reject('MERCHANT_NOT_FOUND', { field: 'merchantId', detail: payload.merchantId })
    const from = requireDebitAccount(context.state, payload.fromAccountNo)
    requireCurrency(from, BASE_CURRENCY)
    const amount = postingAmount(payload.amount, BASE_CURRENCY)
    requireRailRange('QRIS', amount)
    return pay(context, from, amount, {
      txnCode: 'QRP', settlementGl: rail('QRIS').settlementGl, charge: rail('QRIS').fee, summary: `QRIS payment to ${merchant.name}`,
      narrative: `QRIS ${merchant.merchantId} ${merchant.name}`, needsAuthority: false, result: { merchantId: merchant.merchantId },
    })
  },
}
