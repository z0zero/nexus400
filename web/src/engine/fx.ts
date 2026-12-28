/** FX quotes: the usable rate and the IDR amount of a deal. */
import { BASE_CURRENCY, postingScale } from './catalog'
import { daysBetween } from './calendar'
import { reject } from './errors'
import { type Minor, STORAGE_SCALE, parseRate, pow10, roundToPosting } from './money'
import { parameterInteger } from './risk'
import type { EngineState, FxRate } from './types'

/** Latest rate dated on or before the business date and not older than fx.rate.maxAgeDays. */
export function usableRate(state: EngineState, currency: string): FxRate | null {
  const today = state.day.businessDate
  let latest: FxRate | null = null
  for (const rate of state.fxRates) {
    if (rate.currency === currency && rate.rateDate <= today && (latest === null || rate.rateDate > latest.rateDate)) latest = rate
  }
  if (latest === null || daysBetween(latest.rateDate, today) > parameterInteger(state, 'fx.rate.maxAgeDays')) return null
  return latest
}

export interface FxQuote {
  readonly rate: string
  readonly rateDate: string
  readonly idr: Minor
}

/** The customer sells foreign currency at the bank's buy rate and buys it at the sell rate. */
export function quoteDeal(state: EngineState, currency: string, customerSells: boolean, foreign: Minor): FxQuote {
  const usable = usableRate(state, currency) ?? reject('FX_RATE_UNAVAILABLE', { field: 'foreignAmount', detail: currency })
  const rate = customerSells ? usable.buy : usable.sell
  const idr = roundToPosting(foreign * parseRate(rate), pow10(STORAGE_SCALE + 6), postingScale(BASE_CURRENCY))
  return { rate, rateDate: usable.rateDate, idr }
}
