import type { Account, Schemas } from '@/data/contract'
import { postingBranch, type Currency, type DraftLine } from '@/data/posting'
import { fill, type TextRef, type Values } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { errorText } from '@/i18n/errors'
import { fx } from '@/i18n/fx.id'
import { isIsoDate } from '@/lib/dates'
import { fromScaled, pow10, toMoney, toScaled } from '@/lib/exact'
import { compare, formatDecimal, formatMoneyWithSymbol, parseAmount, subtract, type Decimal } from '@/lib/money'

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

type Side = Pick<Account, 'accountNo' | 'branch' | 'controlGl' | 'currency'>
const onAccount = ({ accountNo, branch, controlGl, currency }: Side, drCr: 'D' | 'C', amount: Decimal): DraftLine => ({ branch, gl: controlGl, accountNo, currency, drCr, amount })
const onPosition = (gl: string, currency: Currency, drCr: 'D' | 'C', amount: Decimal): DraftLine => ({ branch: postingBranch(gl, ''), gl, currency, drCr, amount })

/** FXD. Each currency balances on its own through the exchange position. */
export const dealLines = (from: Side, to: Side, { selling, currency, foreign, idr }: Deal): DraftLine[] =>
  selling
    ? [onAccount(from, 'D', foreign), onPosition(POSITION, currency, 'C', foreign), onPosition(COUNTER_VALUE, BASE, 'D', idr), onAccount(to, 'C', idr)]
    : [onAccount(from, 'D', idr), onPosition(COUNTER_VALUE, BASE, 'C', idr), onPosition(POSITION, currency, 'D', foreign), onAccount(to, 'C', foreign)]

const isOpenForCredit = ({ kind, status, restriction }: Account) => (kind === 'SAVINGS' || kind === 'GIRO') && status === 'ACTIVE' && (restriction === 'NONE' || restriction === 'DEBIT')

/** The accounts of the same customer that can take the other side: rupiah against foreign currency, never two of a kind. */
export const otherSides = (from: Account | undefined, accounts: readonly Account[]): Account[] =>
  from ? accounts.filter((account) => account.accountNo !== from.accountNo && isForeign(account.currency) !== isForeign(from.currency) && isOpenForCredit(account)) : []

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

export interface Problem<Field extends string> {
  field: Field
  text: TextRef
}

type Key = Parameters<typeof fx.ref>[0]
const message = (key: Key, values?: Values): TextRef => {
  const { en, id } = fx.ref(key)
  return { en: fill(en, values), id: fill(id, values) }
}

function sourceProblem(text: string, from: Account | undefined): TextRef | undefined {
  if (!text.trim()) return message('error.from.empty')
  if (!from || (from.kind !== 'SAVINGS' && from.kind !== 'GIRO')) return message('error.unknownAccount', { number: text.trim() })
  if (from.status !== 'ACTIVE') return errorText(from.status === 'CLOSED' ? 'ACCOUNT_CLOSED' : from.status === 'DORMANT' ? 'ACCOUNT_DORMANT' : 'ACCOUNT_INACTIVE')
  if (from.restriction === 'ALL' || from.restriction === 'DEBIT') return errorText('ACCOUNT_RESTRICTED')
  return undefined
}

/** Checks that can be explained at a field. The engine repeats them and has the last word. */
export function checkDeal(draft: DealDraft, from: Account | undefined, to: Account | undefined, rate: DatedRate | undefined): Problem<DealField>[] {
  const problems: Problem<DealField>[] = []
  const source = sourceProblem(draft.from, from)
  if (source) problems.push({ field: 'from', text: source })
  else if (!to) problems.push({ field: 'to', text: message('error.to.empty') })
  const currency = from && isForeign(from.currency) ? from.currency : to?.currency
  const parsed = parseAmount(draft.amount, currency ?? 'USD')
  if (!parsed.ok) problems.push({ field: 'amount', text: common.ref(`amount.${parsed.problem}`) })
  else if (from && to && !source) {
    if (!rate?.usable) problems.push({ field: 'amount', text: errorText('FX_RATE_UNAVAILABLE') })
    else {
      const deal = dealOf(rate, isForeign(from.currency), parsed.value)
      if (compare(from.availableBalance, deal.selling ? deal.foreign : deal.idr) < 0) problems.push({ field: 'amount', text: message('error.funds', { amount: formatMoneyWithSymbol(from.availableBalance, from.currency) }) })
    }
  }
  return problems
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

export function checkRate(draft: RateDraft, businessDate: string): Problem<RateField>[] {
  const problems: Problem<RateField>[] = []
  if (!CURRENCIES.some((code) => code === draft.currency)) problems.push({ field: 'currency', text: message('error.currency') })
  const date = draft.rateDate || businessDate
  if (!isIsoDate(date) || date > businessDate) problems.push({ field: 'rateDate', text: message('error.date') })
  const values = (['buy', 'mid', 'sell'] as const).map((field) => ({ field, parsed: parseRate(draft[field]) }))
  for (const { field, parsed } of values) if (!parsed.ok) problems.push({ field, text: message(`rate.${parsed.problem}`) })
  const [buy, mid, sell] = values.map(({ parsed }) => (parsed.ok ? parsed.value : undefined))
  if (buy && mid && isHigher(buy, mid)) problems.push({ field: 'buy', text: message('error.buy') })
  if (mid && sell && isHigher(mid, sell)) problems.push({ field: 'sell', text: message('error.sell') })
  return problems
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
