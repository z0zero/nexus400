import products from '@contracts/catalog/products.json'
import type { Account, DataOf } from '@/data/contract'
import { isBusinessDay, nextBusinessDay } from '@/data/calendar'
import { addMonths, daysBetween } from '@/lib/dates'
import { interestOf, interestTax, type TaxRule } from '@/lib/interest'
import { add, compare, formatMoneyWithSymbol, fromMinor, subtract, toMinor, type Decimal } from '@/lib/money'
import { deposits as words } from '@/i18n/deposits.id'
import { accountProblem, amountOf, amountProblem, fundsProblem, messageOf, problemsOf, type Problem } from '@/ui/posting/checks'
import { completeJournal, onAccount, onGl, type PostingLine } from '@/ui/posting/lines'

export type Deposit = DataOf<'term-deposits'>['items'][number]
export type DepositDetail = DataOf<'term-deposits/{accountNo}'>
export type Instruction = Deposit['instruction']

export const INSTRUCTIONS = ['PAYOUT', 'ROLLOVER_PRINCIPAL', 'ROLLOVER_ALL'] as const satisfies readonly Instruction[]
export const isInstruction = (value: string): value is Instruction => (INSTRUCTIONS as readonly string[]).includes(value)

export interface DepositProduct {
  code: string
  rate: Decimal
  termMonths: number
  minPlacement: Decimal
}

export const DEPOSIT_PRODUCTS: readonly DepositProduct[] = products.products.flatMap((product) =>
  product.kind === 'TERM_DEPOSIT' ? [{ code: product.code, rate: product.rate ?? '0.000000', termMonths: product.termMonths ?? 0, minPlacement: product.minPlacement ?? '0.00' }] : [],
)
export const depositProduct = (code: string): DepositProduct | undefined => DEPOSIT_PRODUCTS.find((product) => product.code === code)

/** Maturity classes of the contract: calendar days from the business date to the maturity date. */
export const BUCKETS = [
  { bucket: 'UP_TO_7', limit: 7 },
  { bucket: 'FROM_8_TO_30', limit: 30 },
  { bucket: 'FROM_31_TO_90', limit: 90 },
  { bucket: 'FROM_91_TO_180', limit: 180 },
  { bucket: 'OVER_180', limit: Infinity },
] as const
export type Bucket = (typeof BUCKETS)[number]['bucket']

export const bucketOf = (maturityDate: string, businessDate: string): Bucket => {
  const days = daysBetween(businessDate, maturityDate)
  return BUCKETS.find(({ limit }) => days <= limit)?.bucket ?? 'OVER_180'
}

export interface Rung {
  bucket: Bucket
  count: number
  principal: Decimal
  /** Share of the largest rung in percent, for the length of its bar. */
  share: number
}

/** Principal of active deposits per maturity class, soonest first. Classes without a deposit stay, because the gap matters. */
export function ladderOf(deposits: readonly Pick<Deposit, 'status' | 'maturityDate' | 'principal'>[], businessDate: string): Rung[] {
  const active = deposits.filter(({ status }) => status === 'ACTIVE')
  const rungs = BUCKETS.map(({ bucket }) => {
    const own = active.filter(({ maturityDate }) => bucketOf(maturityDate, businessDate) === bucket)
    return { bucket, count: own.length, sum: own.reduce((total, { principal }) => total + toMinor(principal), 0n) }
  })
  const largest = rungs.reduce((most, { sum }) => (sum > most ? sum : most), 0n)
  return rungs.map(({ bucket, count, sum }) => ({ bucket, count, principal: fromMinor(sum), share: largest === 0n ? 0 : Number((sum * 100n) / largest) }))
}

export interface Term {
  startDate: string
  maturityDate: string
  /** Calendar days that earn interest. */
  days: number
}

export function termOf(startDate: string, months: number): Term {
  const maturityDate = addMonths(startDate, months)
  return { startDate, maturityDate, days: daysBetween(startDate, maturityDate) }
}

/** Maturity runs at the start of the first business day on or after the maturity date. */
export const postsOn = (maturityDate: string): string => (isBusinessDay(maturityDate) ? maturityDate : nextBusinessDay(maturityDate))

export interface Yield {
  gross: Decimal
  tax: Decimal
  net: Decimal
}

/** Interest of a whole term after tax. The term deposit rate never changes within a term. */
export function yieldOf(principal: Decimal, rate: Decimal, days: number, tax: TaxRule): Yield {
  const gross = interestOf(principal, rate, days, 'IDR')
  const withheld = interestTax(gross, principal, 'IDR', tax)
  return { gross, tax: withheld, net: subtract(gross, withheld) }
}

const DEPOSIT_GL = '2030'

/** The placement journal. The new account gets its number when it posts, at the branch of the source. */
export const placementLines = (from: Account, amount: Decimal): readonly PostingLine[] => completeJournal([onAccount(from, 'D', amount), { ...onGl(from.branch, DEPOSIT_GL, 'C', amount), opens: true }])

interface Sides {
  deposit: Pick<DepositDetail, 'accountNo' | 'customerName' | 'branch' | 'principal'>
  linked: Account
}

const onDeposit = ({ deposit }: Sides, drCr: 'D' | 'C', amount: Decimal): PostingLine => onAccount({ ...deposit, controlGl: DEPOSIT_GL, currency: 'IDR' }, drCr, amount)

/** The maturity journal under one instruction, after SPEC section 6. */
export function maturityLines(sides: Sides, instruction: Instruction, { gross, tax }: Pick<Yield, 'gross' | 'tax'>): readonly PostingLine[] {
  const { deposit, linked } = sides
  const receives = (drCr: 'D' | 'C', amount: Decimal) => (instruction === 'ROLLOVER_ALL' ? onDeposit(sides, drCr, amount) : onAccount(linked, drCr, amount))
  return completeJournal([
    onGl(deposit.branch, '2100', 'D', gross),
    receives('C', gross),
    receives('D', tax),
    onGl(deposit.branch, '2200', 'C', tax),
    ...(instruction === 'PAYOUT' ? [onDeposit(sides, 'D', deposit.principal), onAccount(linked, 'C', deposit.principal)] : []),
  ])
}

/** The journal of an early break: accrued interest goes back to expense, the principal to the customer. */
export function breakLines(sides: Sides, forfeited: Decimal): readonly PostingLine[] {
  const { deposit, linked } = sides
  return completeJournal([onGl(deposit.branch, '2100', 'D', forfeited), onGl(deposit.branch, '5020', 'C', forfeited), onDeposit(sides, 'D', deposit.principal), onAccount(linked, 'C', deposit.principal)])
}

export interface Outcome {
  /** Paid to the linked account on maturity. */
  paid: Decimal
  /** The next term. Missing when the deposit ends. */
  next?: Term & { principal: Decimal; rate: Decimal }
}

/** What one instruction leads to. A rollover starts from the maturity date with the rate and term of the product at that time. */
export function outcomeOf(deposit: Pick<Deposit, 'principal' | 'maturityDate' | 'productCode' | 'rate' | 'termMonths'>, instruction: Instruction, { net }: Pick<Yield, 'net'>): Outcome {
  if (instruction === 'PAYOUT') return { paid: add(deposit.principal, net) }
  const product = depositProduct(deposit.productCode)
  const next = { ...termOf(deposit.maturityDate, product?.termMonths ?? deposit.termMonths), rate: product?.rate ?? deposit.rate }
  return instruction === 'ROLLOVER_ALL' ? { paid: '0.00', next: { ...next, principal: add(deposit.principal, net) } } : { paid: net, next: { ...next, principal: deposit.principal } }
}

export interface PlacementDraft {
  from: string
  product: string
  amount: string
  instruction: string
}

/** Checks that can be explained at a field. The engine repeats them and has the last word. */
export function checkPlacement({ from, product, amount }: PlacementDraft, account: Account | undefined): readonly Problem<keyof PlacementDraft>[] {
  const source = accountProblem(from, account, 'DEBIT')
  const minimum = depositProduct(product)?.minPlacement ?? '0.00'
  const value = amountOf(amount)
  return problemsOf<keyof PlacementDraft>([
    ['from', source],
    ['amount', amountProblem(amount)],
    ['amount', value && compare(value, minimum) < 0 ? messageOf(words, 'error.amount.minimum', { minimum: formatMoneyWithSymbol(minimum, 'IDR') }) : undefined, ['product']],
    ['amount', source ? undefined : fundsProblem(account, value), ['from']],
  ])
}
