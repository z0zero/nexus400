import chart from '@contracts/catalog/gl-accounts.json'
import type { Account } from '@/data/contract'
import { fromMinor, isZero, toMinor, type Decimal } from '@/lib/money'

export const HEAD_OFFICE = '000'
const INTER_BRANCH = '1900'
const CENTRALISED = new Set(chart.accounts.filter(({ centralised }) => centralised).map(({ code }) => code))

/** Settlement, suspense and exchange position accounts always post at the head office. */
export const postingBranch = (gl: string, branch: string): string => (CENTRALISED.has(gl) ? HEAD_OFFICE : branch)

/** A journal line before it is posted, in the order of SPEC section 3. */
export interface PostingLine {
  branch: string
  gl: string
  currency: string
  account?: Pick<Account, 'accountNo' | 'customerName'>
  /** The line of an account that gets its number when the command posts. */
  opens?: boolean
  drCr: 'D' | 'C'
  amount: Decimal
}

type Side = Pick<Account, 'accountNo' | 'customerName' | 'branch' | 'controlGl' | 'currency'>

export const onAccount = (account: Side, drCr: 'D' | 'C', amount: Decimal): PostingLine => ({ branch: account.branch, gl: account.controlGl, currency: account.currency, account, drCr, amount })
export const onGl = (branch: string, gl: string, drCr: 'D' | 'C', amount: Decimal, currency = 'IDR'): PostingLine => ({ branch: postingBranch(gl, branch), gl, currency, drCr, amount })

/** Debit and credit exchanged: what a reversal of these lines posts. */
export const reversed = (lines: readonly PostingLine[]): PostingLine[] => lines.map((line) => ({ ...line, drCr: line.drCr === 'D' ? 'C' : 'D' }))

/**
 * The journal these business lines become: lines of zero are left out, and every branch that does not balance on
 * its own gets one line on the inter-branch account, in each currency.
 */
export function completeJournal(business: readonly PostingLine[]): readonly PostingLine[] {
  const lines = business.filter(({ amount }) => !isZero(amount))
  const net = new Map<string, { branch: string; currency: string; difference: bigint }>()
  for (const { branch, currency, drCr, amount } of lines) {
    const key = `${branch}/${currency}`
    const difference = (net.get(key)?.difference ?? 0n) + (drCr === 'D' ? toMinor(amount) : -toMinor(amount))
    net.set(key, { branch, currency, difference })
  }
  const between = [...net]
    .filter(([, { difference }]) => difference !== 0n)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([, { branch, currency, difference }]) => onGl(branch, INTER_BRANCH, difference > 0n ? 'C' : 'D', fromMinor(difference > 0n ? difference : -difference), currency))
  return [...lines, ...between]
}
