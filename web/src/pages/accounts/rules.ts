import products from '@contracts/catalog/products.json'
import type { Account, Customer } from '@/data/contract'
import { isBusinessDay, nextBusinessDay } from '@/data/calendar'
import { addDays, daysBetween } from '@/lib/dates'
import { accounts } from '@/i18n/accounts.id'
import type { TextRef } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { interestTax, tierRate, type TaxRule } from '@/lib/interest'
import { add, subtract, type Decimal } from '@/lib/money'
import { accountProblem, messageOf, problemsOf, type Problem } from '@/ui/posting/checks'
import { completeJournal, onAccount, onGl, type PostingLine } from '@/ui/posting/lines'

export type Restriction = Account['restriction']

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

export interface IdleCount {
  /** Day number of the business date. The date of the last customer transaction is day 1. */
  day: number
  since: string
  inactiveAfter: number
  dormantAfter: number
  /** Business dates whose end of day sets the status, if no customer transaction comes first. For a status that is set already: the day after the limit. */
  inactiveOn: string
  dormantOn: string
}

const firstBusinessDay = (date: string): string => (isBusinessDay(date) ? date : nextBusinessDay(date))

/** The end of day changes the status once the day number is above the limit, so on limit + 1, moved to a business day. */
export function idleCount(account: Pick<Account, 'productCode' | 'lastCustomerTxnOn' | 'openedOn' | 'status'>, businessDate: string): IdleCount | undefined {
  const product = productOf(account.productCode)
  if (!product || account.status === 'CLOSED') return undefined
  const since = account.lastCustomerTxnOn ?? account.openedOn
  const changesOn = (after: number, changed: boolean) => {
    const over = addDays(since, after)
    if (changed) return over
    // A limit that has passed without its change is met at the next end of day, which is today's.
    const reached = firstBusinessDay(over)
    return reached < businessDate ? businessDate : reached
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

export interface OpeningDraft {
  customer: string
  product: string
  currency: string
}

/** Only an active customer file can get an account. */
export const checkOpening = ({ customer }: OpeningDraft, file: Customer | undefined): readonly Problem<keyof OpeningDraft>[] =>
  problemsOf<keyof OpeningDraft>([
    ['customer', customer.trim() ? undefined : accounts.ref('open.customer.empty')],
    ['customer', file ? undefined : messageOf(accounts, 'open.customer.unknown', { number: customer.trim() })],
    ['customer', file?.status === 'ACTIVE' ? undefined : errorText('CUSTOMER_INACTIVE')],
  ])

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

/** Why an account cannot take the payout, in the order of the engine. */
export function payoutProblem(account: Pick<Account, 'accountNo' | 'currency'>, text: string, payout: Account | undefined): TextRef | undefined {
  const problem = accountProblem(text, payout, 'CREDIT', 'ANY')
  if (!payout) return problem
  if (payout.accountNo === account.accountNo) return accounts.ref('close.payout.same')
  return problem ?? (payout.currency === account.currency ? undefined : errorText('CURRENCY_MISMATCH'))
}

/** The closing journal. Without a payout account it is missing its last line, so the page shows it only when there is one. */
export const closingLines = (account: Account, payout: Account | undefined, { interest, tax, payout: total }: Closing): readonly PostingLine[] =>
  completeJournal([
    onGl(account.branch, '2100', 'D', interest, account.currency),
    onAccount(account, 'C', interest),
    onAccount(account, 'D', tax),
    onGl(account.branch, '2200', 'C', tax, account.currency),
    onAccount(account, 'D', total),
    ...(payout ? [onAccount(payout, 'C', total)] : []),
  ])

/** Whether the summary of a request names this account or one of its holds. Lists carry no payload. */
export function concerns(summary: string, numbers: readonly string[]): boolean {
  const words = summary.replaceAll('-', '').split(/[^A-Za-z0-9]+/)
  return numbers.some((number) => words.includes(number))
}
