import type { BankClient } from '@/data/client'

/** A journal line in one string, for example 'D 001 1020 2750000.00'. Customer accounts follow their GL. */
const text = (drCr: string, branch: string, gl: string, accountNo: string | null | undefined, amount: string) => [drCr, branch, gl, accountNo, amount].filter(Boolean).join(' ')

interface Previewed {
  drCr: 'D' | 'C'
  branch: string
  gl: string
  account?: { accountNo: string }
  amount: string
}

export const previewed = (lines: readonly Previewed[]): string[] => lines.map(({ drCr, branch, gl, account, amount }) => text(drCr, branch, gl, account?.accountNo, amount))

/** Lines the bank posted under a reference, in posting order. */
export async function posted(client: BankClient, reference: string | null | undefined): Promise<string[]> {
  if (!reference) throw new Error('nothing was posted')
  return (await client.read('journals/{reference}', { reference })).lines.map(({ drCr, branch, gl, accountNo, amount }) => text(drCr, branch, gl, accountNo, amount))
}
