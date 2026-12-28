import { type CommandResult, type OperationCode, type Payloads, SimulationEngine, type SeedOverrides } from '@/engine'
import type { EngineState } from '@/engine/types'

/** A clock that advances one second per reading and identifiers that count up. */
export function createEngine(seedOverrides?: SeedOverrides): SimulationEngine {
  let now = Date.UTC(2026, 0, 30, 2, 0, 0)
  let id = 0
  return SimulationEngine.fromCoreSeed({ seedOverrides, clock: () => (now += 1000), newCorrelationId: () => `corr-${(id += 1)}` })
}

let sequence = 0
export const newKey = (): string => `test-key-${(sequence += 1)}`

export function run<K extends OperationCode>(engine: SimulationEngine, userId: string, operation: K, payload: Payloads[K], options: { channel?: string; key?: string } = {}): CommandResult {
  return engine.execute({ operation, userId, payload, channel: options.channel ?? 'TELLER', requestKey: options.key ?? newKey() })
}

/** The error symbol, or the status when the command was accepted. */
export const outcome = (result: CommandResult): string => result.error?.symbol ?? result.status

export function approve(engine: SimulationEngine, userId: string, pending: CommandResult): CommandResult {
  return run(engine, userId, 'APPROVE', { approvalId: pending.approvalId ?? '' })
}

export const balance = (engine: SimulationEngine, accountNo: string): string | undefined => engine.state.accounts[accountNo]?.ledgerBalance

export function batch(engine: SimulationEngine, kind: Payloads['BATCH_RUN']['kind'], businessDate: string, failAtStep?: string): CommandResult {
  return run(engine, 'OPER01', 'BATCH_RUN', { kind, businessDate, ...(failAtStep ? { failAtStep } : {}) })
}

/** Business data only: audit records are written for failures as well, by design. */
export function businessState(state: EngineState): unknown {
  return JSON.parse(JSON.stringify({ ...state, audit: undefined, sequences: { ...state.sequences, audit: 0 } }))
}
