import products from '@contracts/catalog/products.json'
import type { Account } from '@/data/contract'
import { addDays, daysBetween, isBusinessDay, nextBusinessDay } from '@/engine/calendar'
import { interestTax, tierRate, type TaxRule } from '@/lib/interest'
import { add, fromMinor, isZero, subtract, toMinor, type Decimal } from '@/lib/money'
import type { PreviewLine } from '@/ui/usePreviewEntries'

export type Restriction = Account['restriction']

export const isTransactional = ({ kind }: Pick<Account, 'kind'>): boolean => kind === 'SAVINGS' || kind === 'GIRO'

/** Terms of an account product from the shared catalogue. A tier is ascending by balance. */
export interface AccountProduct {
  code: string
  /** Digits after the branch in every number of this product. */
  numberClass: string
  currencies: readonly string[]
  monthlyFee: Decimal
  inactiveAfterDays: number
  dormantAfterDays: number
  rateTiers: readonly { minBalance: Decimal; rate: Decimal }[]
}

/** Products a customer can open as an account. Term deposits and loans have their own pages. */
export const ACCOUNT_PRODUCTS: readonly AccountProduct[] = products.products.flatMap((product) =>
  product.kind === 'SAVINGS' || product.kind === 'GIRO'
    ? [{ code: product.code, numberClass: product.class, currencies: product.currencies, monthlyFee: product.monthlyFee ?? '0.00', inactiveAfterDays: product.inactiveAfterDays ?? 0, dormantAfterDays: product.dormantAfterDays ?? 0, rateTiers: product.rateTiers ?? [] }]
    : [],
)
export const productOf = (code: string): AccountProduct | undefined => ACCOUNT_PRODUCTS.find((product) => product.code === code)
export const PRODUCT_CODES: readonly string[] = products.products.map(({ code }) => code)
export const CURRENCIES: readonly string[] = [...new Set(products.products.flatMap(({ currencies }) => currencies))]
export const rateOf = (account: Pick<Account, 'productCode' | 'ledgerBalance'>): Decimal => tierRate(productOf(account.productCode)?.rateTiers ?? [], account.ledgerBalance)

export type Obstacle = 'CLOSED' | 'RESTRICTED' | 'INACTIVE' | 'DORMANT'
type Postable = Pick<Account, 'status' | 'restriction'>

/** What stops money from leaving, in the order of the account checks of SPEC section 5. */
export function debitObstacle({ status, restriction }: Postable): Obstacle | undefined {
  if (status === 'CLOSED') return 'CLOSED'
  if (restriction === 'DEBIT' || restriction === 'ALL') return 'RESTRICTED'
  return status === 'INACTIVE' || status === 'DORMANT' ? status : undefined
}

/** What stops money from arriving. An inactive account still takes credits. */
export function creditObstacle({ status, restriction }: Postable): Obstacle | undefined {
  if (status === 'CLOSED') return 'CLOSED'
  if (restriction === 'CREDIT' || restriction === 'ALL') return 'RESTRICTED'
  return status === 'DORMANT' ? 'DORMANT' : undefined
}

export interface IdleCount {
  /** Day number of the business date. The date of the last customer transaction is day 1. */
  day: number
  since: string
  inactiveAfter: number
  dormantAfter: number
  /** Business dates whose end of day sets the status, if no customer transaction comes first. */
  inactiveOn: string
  dormantOn: string
}

const firstBusinessDay = (date: string): string => (isBusinessDay(date) ? date : nextBusinessDay(date))

/** The end of day changes the status once the day number is above the limit, so on limit + 1, moved to a business day. */
export function idleCount(account: Pick<Account, 'productCode' | 'lastCustomerTxnOn' | 'openedOn' | 'status'>, businessDate: string): IdleCount | undefined {
  const product = productOf(account.productCode)
  if (!product || account.status === 'CLOSED') return undefined
  const since = account.lastCustomerTxnOn ?? account.openedOn
  // A limit that has passed without its change is met at the next end of day, which is today's.
  const changesOn = (after: number, changed: boolean) => {
    const reached = firstBusinessDay(addDays(since, after))
    return !changed && reached < businessDate ? businessDate : reached
  }
  return {
    day: daysBetween(since, businessDate) + 1,
    since,
    inactiveAfter: product.inactiveAfterDays,
    dormantAfter: product.dormantAfterDays,
    inactiveOn: changesOn(product.inactiveAfterDays, account.status !== 'ACTIVE'),
    dormantOn: changesOn(product.dormantAfterDays, account.status === 'DORMANT'),
  }
}

export interface Closing {
  /** Interest accrued since the last capitalisation. It is paid on closing. */
  interest: Decimal
  tax: Decimal
  /** What leaves the account: ledger balance plus interest minus tax. */
  payout: Decimal
}

export function closingOf(account: Pick<Account, 'ledgerBalance' | 'accruedPosted' | 'currency'>, tax: TaxRule): Closing {
  const interest = account.accruedPosted
  const withheld = interestTax(interest, account.ledgerBalance, account.currency, tax)
  return { interest, tax: withheld, payout: subtract(add(account.ledgerBalance, interest), withheld) }
}

/** Why an account cannot take the payout, as the symbol of the refusal the bank would give, in its order. */
export function payoutProblem(account: Pick<Account, 'accountNo' | 'currency'>, payout: Pick<Account, 'accountNo' | 'currency' | 'status' | 'restriction'>): 'SAME_ACCOUNT' | 'ACCOUNT_CLOSED' | 'ACCOUNT_RESTRICTED' | 'ACCOUNT_DORMANT' | 'CURRENCY_MISMATCH' | undefined {
  if (payout.accountNo === account.accountNo) return 'SAME_ACCOUNT'
  const obstacle = creditObstacle(payout)
  if (obstacle === 'CLOSED') return 'ACCOUNT_CLOSED'
  if (obstacle === 'RESTRICTED') return 'ACCOUNT_RESTRICTED'
  if (obstacle === 'DORMANT') return 'ACCOUNT_DORMANT'
  return payout.currency === account.currency ? undefined : 'CURRENCY_MISMATCH'
}

/** One GL 1900 line per branch that would not balance on its own, in branch order, after SPEC section 3. */
export function interBranchLines(lines: readonly PreviewLine[]): PreviewLine[] {
  const net = new Map<string, bigint>()
  for (const { branch, drCr, amount } of lines) net.set(branch, (net.get(branch) ?? 0n) + (drCr === 'D' ? toMinor(amount) : -toMinor(amount)))
  return [...net]
    .filter(([, value]) => value !== 0n)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([branch, value]) => ({ gl: '1900', branch, drCr: value > 0n ? 'C' : 'D', amount: fromMinor(value < 0n ? -value : value) }))
}

/** The closing journal. Lines of zero are not posted. */
export function closingLines(account: Account, payout: Account | undefined, { interest, tax, payout: total }: Closing): readonly PreviewLine[] {
  const { branch, controlGl } = account
  const lines: PreviewLine[] = [
    { gl: '2100', branch, drCr: 'D', amount: interest },
    { gl: controlGl, branch, drCr: 'C', amount: interest, account },
    { gl: controlGl, branch, drCr: 'D', amount: tax, account },
    { gl: '2200', branch, drCr: 'C', amount: tax },
    { gl: controlGl, branch, drCr: 'D', amount: total, account },
    ...(payout ? [{ gl: payout.controlGl, branch: payout.branch, drCr: 'C' as const, amount: total, account: payout }] : []),
  ].filter(({ amount }) => !isZero(amount)) as PreviewLine[]
  return payout ? [...lines, ...interBranchLines(lines)] : lines
}

/** Whether the summary of a request names this account or one of its holds. Lists carry no payload. */
export function concerns(summary: string, numbers: readonly string[]): boolean {
  const words = summary.replaceAll('-', '').split(/[^A-Za-z0-9]+/)
  return numbers.some((number) => words.includes(number))
}
