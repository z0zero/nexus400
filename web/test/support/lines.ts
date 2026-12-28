import type { BankClient } from '@/data/client'
import type { PreviewLine } from '@/ui/usePreviewEntries'

/** A line as one comparable text: side, amount, ledger account, branch, customer account. */
const text = (drCr: string, amount: string, gl: string, branch: string, accountNo?: string | null): string => [drCr, amount, gl, branch, accountNo ?? ''].join(' ').trim()

export const previewed = (lines: readonly PreviewLine[]): string[] => lines.map((line) => text(line.drCr, line.amount, line.gl, line.branch, line.account?.accountNo))

/** Lines the bank posted under a reference, in posting order. */
export async function posted(client: BankClient, reference: string): Promise<string[]> {
  const { lines } = await client.read('journals/{reference}', { reference })
  return lines.map((line) => text(line.drCr, line.amount, line.gl, line.branch, line.accountNo))
}
