import type { Account } from '@/data/contract'
import { fromMinor, isZero, toMinor, type Decimal } from '@/lib/money'

export const HEAD_OFFICE = '000'

/** A journal line before it is posted, in the order of SPEC section 3. */
export interface PostingLine {
  branch: string
  gl: string
  account?: Pick<Account, 'accountNo' | 'customerName'>
  drCr: 'D' | 'C'
  amount: Decimal
}

export const onAccount = (account: Account, drCr: 'D' | 'C', amount: Decimal): PostingLine => ({ branch: account.branch, gl: account.controlGl, account, drCr, amount })
export const onGl = (branch: string, gl: string, drCr: 'D' | 'C', amount: Decimal): PostingLine => ({ branch, gl, drCr, amount })

/**
 * The journal these business lines become: lines of zero are left out, and every branch that does not balance on
 * its own gets one line on the inter-branch account.
 */
export function completeJournal(business: readonly PostingLine[]): readonly PostingLine[] {
  const lines = business.filter(({ amount }) => !isZero(amount))
  const net = new Map<string, bigint>()
  for (const { branch, drCr, amount } of lines) net.set(branch, (net.get(branch) ?? 0n) + (drCr === 'D' ? toMinor(amount) : -toMinor(amount)))
  const interBranch = [...net]
    .filter(([, difference]) => difference !== 0n)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([branch, difference]) => onGl(branch, '1900', difference > 0n ? 'C' : 'D', fromMinor(difference > 0n ? difference : -difference)))
  return [...lines, ...interBranch]
}
