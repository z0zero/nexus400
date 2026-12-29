import chart from '@contracts/catalog/gl-accounts.json'
import branchFile from '@contracts/catalog/branches.json'
import type { BankClient } from './client'
import type { DataOf, Schemas } from './contract'
import { toMinor } from '@/lib/money'

export type GlClass = Schemas['GlClass']

export interface GlAccount {
  code: string
  class: GlClass
  /** The side on which a balance is expected. */
  normal: 'D' | 'C'
  centralised: boolean
  manual: boolean
}

const NORMAL = chart.normalBalance as Record<GlClass, 'D' | 'C'>
export const GL_ACCOUNTS: readonly GlAccount[] = chart.accounts.map(({ code, class: kind, centralised, manual }) => ({ code, class: kind as GlClass, normal: NORMAL[kind as GlClass], centralised, manual }))
export const glAccount = (code: string): GlAccount | undefined => GL_ACCOUNTS.find((account) => account.code === code)

export const BRANCHES: readonly string[] = branchFile.branches.map(({ code }) => code)
/** Customers and their accounts belong to a branch, never to the head office. */
export const CUSTOMER_BRANCHES: readonly string[] = branchFile.branches.filter(({ kind }) => kind === 'BRANCH').map(({ code }) => code)
export const CURRENCIES = ['IDR', 'USD', 'SGD', 'EUR'] as const

/** Rupiah first, then the foreign currencies in the order of the exchange board. */
export const byCurrency = (left: string, right: string): number => CURRENCIES.indexOf(left as (typeof CURRENCIES)[number]) - CURRENCIES.indexOf(right as (typeof CURRENCIES)[number])

export interface LedgerScope {
  currency?: string
  branch?: string
  from?: string
  to?: string
}

/** Where a figure leads: its account in the ledger, from the start of the year unless a period is given. */
export function ledgerPath(gl: string, { currency, branch, from, to }: LedgerScope = {}): string {
  const query = new URLSearchParams()
  if (currency && currency !== 'IDR') query.set('currency', currency)
  if (branch) query.set('branch', branch)
  if (from) query.set('from', from)
  if (to) query.set('to', to)
  const text = query.toString()
  return `/ledger/${gl}${text ? `?${text}` : ''}`
}

/** Calendar days that one account statement may cover, both ends included, after the contract. */
export const MAX_STATEMENT_DAYS = 366

export const yearStart = (date: string): string => `${date.slice(0, 4)}-01-01`

export type TrialBalance = DataOf<'gl/trial-balance'>
type TrialRow = TrialBalance['rows'][number]

/** Debit minus credit. */
export const closingOf = ({ closingDebit, closingCredit }: Pick<TrialRow, 'closingDebit' | 'closingCredit'>): bigint => toMinor(closingDebit) - toMinor(closingCredit)

/** The trial balance of every branch on one date. */
export const readBranchBooks = async (client: BankClient, { businessDate }: { businessDate?: string }, signal?: AbortSignal): Promise<TrialBalance[]> =>
  Promise.all(BRANCHES.map((branch) => client.read('gl/trial-balance', { businessDate, branch }, signal)))

/** The balance of one GL, debit minus credit, in the books of a branch. */
export function balanceIn(books: readonly TrialBalance[], branch: string, gl: string, currency: string): bigint {
  const row = books.find((book) => book.branch === branch)?.rows.find((one) => one.gl === gl && one.currency === currency)
  return row ? closingOf(row) : 0n
}
