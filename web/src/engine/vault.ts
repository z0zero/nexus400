/** Vault cash is GL 1010 per branch and currency, computed from the journal lines. */
import { reject } from './errors'
import { type DraftLine, glBalances, signed } from './journal'
import { type Minor, formatMoney } from './money'
import type { EngineState } from './types'

const VAULT_GL = '1010'

/** Refuses a vault that would fall below zero. Lines that add as much as they take are fine. */
export function requireVaultCash(state: EngineState, lines: readonly DraftLine[], field: string): void {
  const taken = new Map<string, Minor>()
  for (const line of lines.filter((item) => item.gl === VAULT_GL)) {
    const key = `${line.branch}/${VAULT_GL}/${line.currency}`
    taken.set(key, (taken.get(key) ?? 0n) - signed(line, line.amount))
  }
  if (taken.size === 0) return
  const balances = glBalances(state)
  for (const [key, amount] of taken) {
    const cash = balances.get(key) ?? 0n
    if (amount > 0n && amount > cash) reject('VAULT_INSUFFICIENT_CASH', { field, detail: `${key} ${formatMoney(cash)}` })
  }
}
