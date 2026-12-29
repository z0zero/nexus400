import type { Account, Schemas } from '@/data/contract'
import type { TextRef } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { fx } from '@/i18n/fx.id'
import { daysBetween, isIsoDate } from '@/lib/dates'
import { fromScaled, pow10, toMoney, toScaled } from '@/lib/exact'
import { compare, formatDecimal, formatMoneyWithSymbol, subtract, type Decimal } from '@/lib/money'
import { accountProblem, amountFinding, amountOf, isTransactional, messageOf, obstacleOf, problemsOf, type Problem } from '@/ui/posting/checks'
import { completeJournal, HEAD_OFFICE, onAccount, onGl, type PostingLine } from '@/ui/posting/lines'

type Currency = Schemas['CurrencyCode']

/** Exchange rules of SPEC sections 3 and 6. The page shows with them what the engine will post, and a test compares both. */

export type Rate = Schemas['FxRateRecord']
export type DatedRate = Schemas['FxRate']

const BASE = 'IDR'
const POSITION = '1300'
const COUNTER_VALUE = '1310'
const SCALE = 6
const LIMIT = 10n ** 15n

export const CURRENCIES = ['USD', 'SGD', 'EUR'] as const satisfies readonly Currency[]
export const SIDES = ['buy', 'mid', 'sell'] as const satisfies readonly (keyof Rate)[]
export const isForeign = (currency: string): boolean => currency !== BASE

/** Rates show two decimals, and more only where a rate has them. */
export const rateText = (rate: Decimal): string => formatDecimal(rate, 2)

export const rateDifference = (left: Decimal, right: Decimal): Decimal => fromScaled(toScaled(left, SCALE) - toScaled(right, SCALE), SCALE)

/** A change carries its sign, so that a rise and a fall differ without colour. */
export const changeText = (change: Decimal): string => (/^[^-]*[1-9]/.test(change) ? `+${rateText(change)}` : rateText(change))

export interface Deal {
  /** The customer sells foreign currency, so the bank buys it. */
  selling: boolean
  currency: Currency
  foreign: Decimal
  rate: Decimal
  middle: Decimal
  rateDate: string
  idr: Decimal
  /** The same amount at the middle rate, and what the customer pays or gives up against it. */
  atMiddle: Decimal
  margin: Decimal
}

/** round(foreign * rate) in rupiah */
export const inRupiah = (foreign: Decimal, rate: Decimal): Decimal => toMoney(toScaled(foreign, 2) * toScaled(rate, SCALE), pow10(2 + SCALE), BASE)

export function dealOf({ currency, rateDate, buy, mid, sell }: Rate, selling: boolean, foreign: Decimal): Deal {
  const rate = selling ? buy : sell
  const [idr, atMiddle] = [inRupiah(foreign, rate), inRupiah(foreign, mid)]
  return { selling, currency, foreign, rate, middle: mid, rateDate, idr, atMiddle, margin: selling ? subtract(atMiddle, idr) : subtract(idr, atMiddle) }
}

/** FXD. Each currency balances on its own through the exchange position, which head office keeps. */
export function dealLines(from: Account, to: Account, { selling, currency, foreign, idr }: Deal): readonly PostingLine[] {
  const [position, counter] = selling ? (['C', 'D'] as const) : (['D', 'C'] as const)
  const foreignSide = onGl(HEAD_OFFICE, POSITION, position, foreign, currency)
  const rupiahSide = onGl(HEAD_OFFICE, COUNTER_VALUE, counter, idr, BASE)
  return completeJournal(selling ? [onAccount(from, 'D', foreign), foreignSide, rupiahSide, onAccount(to, 'C', idr)] : [onAccount(from, 'D', idr), rupiahSide, foreignSide, onAccount(to, 'C', foreign)])
}

/** The accounts of the same customer that can take the other side: rupiah against foreign currency, never two of a kind. */
export const otherSides = (from: Account | undefined, accounts: readonly Account[]): Account[] =>
  from ? accounts.filter((account) => account.accountNo !== from.accountNo && isForeign(account.currency) !== isForeign(from.currency) && isTransactional(account) && !obstacleOf(account, 'CREDIT')) : []

export interface DealDraft {
  from: string
  to: string
  amount: string
}
export type DealField = keyof DealDraft

export interface RateDraft {
  currency: string
  /** Empty until chosen: then the business date applies. */
  rateDate: string
  buy: string
  mid: string
  sell: string
}
export type RateField = keyof RateDraft

/** Checks that can be explained at a field. The engine repeats them and has the last word. */
export function checkDeal(draft: DealDraft, from: Account | undefined, to: Account | undefined, rate: DatedRate | undefined): readonly Problem<DealField>[] {
  const currency = (from && isForeign(from.currency) ? from.currency : to?.currency) ?? 'USD'
  const source = accountProblem(draft.from, from, 'DEBIT', 'ANY')
  const amount = amountOf(draft.amount, currency)
  const deal = from && to && !source && amount && rate?.usable ? dealOf(rate, isForeign(from.currency), amount) : undefined
  return problemsOf<DealField>([
    ['from', source],
    ['to', source || to ? undefined : fx.ref('error.to.empty'), ['from']],
    amountFinding(draft.amount, currency, ['from', 'to']),
    ['amount', from && to && !source && !rate?.usable ? errorText('FX_RATE_UNAVAILABLE') : undefined, ['from', 'to']],
    ['amount', deal && from && compare(from.availableBalance, deal.selling ? deal.foreign : deal.idr) < 0 ? messageOf(fx, 'error.funds', { amount: formatMoneyWithSymbol(from.availableBalance, from.currency) }) : undefined, ['from', 'to']],
  ])
}

export type RateProblem = 'EMPTY' | 'FORMAT' | 'SCALE' | 'RANGE'

/** Reads a typed rate like an amount: dots group thousands, a comma starts up to six decimals. */
export function parseRate(text: string): { ok: true; value: Decimal } | { ok: false; problem: RateProblem } {
  const compact = text.replace(/\s/g, '')
  if (compact === '') return { ok: false, problem: 'EMPTY' }
  const match = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(compact)
  if (!match) return { ok: false, problem: 'FORMAT' }
  const fraction = match[2] ?? ''
  if (fraction.length > SCALE) return { ok: false, problem: 'SCALE' }
  const units = BigInt(match[1]!.replaceAll('.', '') + fraction.padEnd(SCALE, '0'))
  return units > 0n && units < LIMIT ? { ok: true, value: fromScaled(units, SCALE) } : { ok: false, problem: 'RANGE' }
}

export const tidyRate = (text: string): string => {
  const parsed = parseRate(text)
  return parsed.ok ? rateText(parsed.value) : text
}

export const isHigher = (left: Decimal, right: Decimal): boolean => toScaled(left, SCALE) > toScaled(right, SCALE)

/** The rate a draft describes, once every field can be read. The order of the three is a separate check. */
export function rateOf(draft: RateDraft, businessDate: string): Rate | undefined {
  const [buy, mid, sell] = [parseRate(draft.buy), parseRate(draft.mid), parseRate(draft.sell)]
  const currency = CURRENCIES.find((code) => code === draft.currency)
  return currency && buy.ok && mid.ok && sell.ok ? { currency, rateDate: draft.rateDate || businessDate, buy: buy.value, mid: mid.value, sell: sell.value } : undefined
}

export function checkRate(draft: RateDraft, businessDate: string): readonly Problem<RateField>[] {
  const date = draft.rateDate || businessDate
  const typed = (side: (typeof SIDES)[number]): TextRef | undefined => {
    const parsed = parseRate(draft[side])
    return parsed.ok ? undefined : fx.ref(`rate.${parsed.problem}`)
  }
  const [buy, mid, sell] = SIDES.map((side) => {
    const parsed = parseRate(draft[side])
    return parsed.ok ? parsed.value : undefined
  })
  return problemsOf<RateField>([
    ['currency', CURRENCIES.some((code) => code === draft.currency) ? undefined : fx.ref('error.currency')],
    ['rateDate', isIsoDate(date) && date <= businessDate ? undefined : fx.ref('error.date')],
    ...SIDES.map((side) => [side, typed(side)] as const),
    ['buy', buy && mid && isHigher(buy, mid) ? fx.ref('error.buy') : undefined, ['mid']],
    ['sell', mid && sell && isHigher(mid, sell) ? fx.ref('error.sell') : undefined, ['mid']],
  ])
}

/** What setting a rate does: it leads from now on, replaces the leading one, belongs to the past, or is too old for any deal. */
export type RateEffect = 'NEW' | 'REPLACES' | 'HISTORY' | 'CORRECTS' | 'TOO_OLD'

/**
 * The rate a new one is held against, and its effect. Deals take the latest date that is not older than the parameter allows,
 * so a rate for an earlier date changes only the history.
 */
export function effectOf(wanted: Rate, latest: DatedRate | undefined, stored: Rate | undefined, businessDate: string, maxAgeDays: string | undefined): { before: Rate | undefined; effect: RateEffect } {
  if (latest && latest.rateDate > wanted.rateDate) return { before: stored, effect: stored ? 'CORRECTS' : 'HISTORY' }
  if (maxAgeDays !== undefined && daysBetween(wanted.rateDate, businessDate) > Number(maxAgeDays)) return { before: latest, effect: 'TOO_OLD' }
  return { before: latest, effect: latest?.rateDate === wanted.rateDate ? 'REPLACES' : 'NEW' }
}

export interface Position {
  currency: Currency
  /** More than zero: the bank holds foreign currency it bought. Less than zero: it sold what it did not hold. */
  open: Decimal
}

type TrialRow = Pick<Schemas['TrialBalance']['rows'][number], 'gl' | 'currency' | 'closingDebit' | 'closingCredit'>

/** Foreign currency bought and not sold again, and the rupiah paid for it. */
export function positionOf(rows: readonly TrialRow[]): { open: Position[]; paid: Decimal } {
  const open = rows.filter(({ gl, closingDebit, closingCredit }) => gl === POSITION && closingDebit !== closingCredit).map(({ currency, closingDebit, closingCredit }) => ({ currency, open: subtract(closingCredit, closingDebit) }))
  const counter = rows.find(({ gl }) => gl === COUNTER_VALUE)
  return { open, paid: counter ? subtract(counter.closingDebit, counter.closingCredit) : '0.00' }
}
