import chart from '@contracts/catalog/gl-accounts.json'
import type { JournalLine, Schemas } from './contract'
import { fromMinor, isZero, toMinor, type Decimal } from '@/lib/money'

export type Currency = Schemas['CurrencyCode']

/** One line of a journal that does not exist yet. */
export interface DraftLine {
  branch: string
  gl: string
  accountNo?: string
  currency: Currency
  drCr: 'D' | 'C'
  amount: Decimal
}

const INTER_BRANCH = '1900'
const HEAD_OFFICE = '000'
const CENTRALISED = new Set(chart.accounts.filter(({ centralised }) => centralised).map(({ code }) => code))

/** Settlement, suspense and exchange position accounts always post at the head office. */
export const postingBranch = (gl: string, branch: string): string => (CENTRALISED.has(gl) ? HEAD_OFFICE : branch)

const signed = ({ drCr, amount }: DraftLine): bigint => (drCr === 'D' ? toMinor(amount) : -toMinor(amount))

/**
 * The journal the lines would post, after SPEC section 3: lines without an amount are left out, and every branch
 * that does not balance on its own gets its inter-branch line.
 */
export function completeLines(lines: readonly DraftLine[]): JournalLine[] {
  const business = lines.filter(({ amount }) => !isZero(amount))
  const net = new Map<string, bigint>()
  for (const line of business) net.set(`${line.branch}/${line.currency}`, (net.get(`${line.branch}/${line.currency}`) ?? 0n) + signed(line))
  const between = [...net.keys()].sort().flatMap((key): DraftLine[] => {
    const difference = net.get(key)!
    const [branch, currency] = key.split('/') as [string, Currency]
    return difference === 0n ? [] : [{ branch, gl: INTER_BRANCH, currency, drCr: difference > 0n ? 'C' : 'D', amount: fromMinor(difference > 0n ? difference : -difference) }]
  })
  return [...business, ...between].map(({ accountNo = null, ...line }, index) => ({ ...line, lineNo: index + 1, accountNo, glName: '', balanceAfter: null }))
}
