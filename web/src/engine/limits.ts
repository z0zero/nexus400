/**
 * Channel limits. A customer channel without a rule for the currency allows nothing, a staff channel
 * has no limits. Usage is the sum of customer debits without fees per account, channel and date.
 */
import { channelLimit } from './catalog'
import type { CommandContext } from './context'
import { reject } from './errors'
import { type Minor, formatMoney, parseMoney } from './money'
import type { Account, EngineState } from './types'

const LIMITED_CHANNELS: ReadonlySet<string> = new Set(['WEB', 'MOBILE', 'ATM'])

const usageKey = (accountNo: string, channel: string, businessDate: string): string => `${accountNo}|${channel}|${businessDate}`

export function usedToday(state: EngineState, accountNo: string, channel: string): Minor {
  return parseMoney(state.limitUsage[usageKey(accountNo, channel, state.day.businessDate)] ?? '0.00')
}

export function checkLimits(context: CommandContext, account: Account, amount: Minor): void {
  const rule = channelLimit(context.channel, context.operation, account.currency)
  if (!rule) {
    if (LIMITED_CHANNELS.has(context.channel)) reject('LIMIT_TXN_EXCEEDED', { field: 'amount', detail: `${account.currency} has no limit on ${context.channel}` })
    return
  }
  if (amount > rule.perTransaction) reject('LIMIT_TXN_EXCEEDED', { field: 'amount', detail: `Limit ${formatMoney(rule.perTransaction)}` })
  const used = usedToday(context.state, account.accountNo, context.channel)
  if (used + amount > rule.daily) reject('LIMIT_DAILY_EXCEEDED', { field: 'amount', detail: `Remaining ${formatMoney(rule.daily - used)}` })
}

export function recordUsage(context: CommandContext, account: Account, amount: Minor): void {
  const key = usageKey(account.accountNo, context.channel, context.state.day.businessDate)
  const used = usedToday(context.state, account.accountNo, context.channel)
  context.work.put(context.state.limitUsage, key, formatMoney(used + amount))
}
