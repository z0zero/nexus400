import type { BankClient } from '@/data/client'
import type { PostingLine } from '@/ui/posting/lines'

interface Line {
  drCr: 'D' | 'C'
  branch: string
  gl: string
  accountNo?: string | null
  amount: string
  currency: string
}

/** A journal line in one string, for example 'D 001 1020 2750000.00'. Customer accounts follow their GL, a foreign currency its amount. */
const text = ({ drCr, branch, gl, accountNo, amount, currency }: Line) => [drCr, branch, gl, accountNo, amount, currency !== 'IDR' && currency].filter(Boolean).join(' ')

/** Lines of a preview. An account that gets its number with the posting takes the one given here. */
export const previewed = (lines: readonly PostingLine[], opened?: string | null): string[] => lines.map((line) => text({ ...line, accountNo: line.opens ? opened : line.account?.accountNo }))

/** Lines the bank posted under a reference, in posting order. */
export async function posted(client: BankClient, reference: string | null | undefined): Promise<string[]> {
  if (!reference) throw new Error('nothing was posted')
  return (await client.read('journals/{reference}', { reference })).lines.map(text)
}
