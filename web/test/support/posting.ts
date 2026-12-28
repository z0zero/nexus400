import type { JournalLine } from '@/data/contract'

/** What a journal line says about money: everything but its position and the balance after it. */
export const essence = (lines: readonly JournalLine[]) => lines.map(({ branch, gl, accountNo, currency, drCr, amount }) => ({ branch, gl, accountNo, currency, drCr, amount }))
