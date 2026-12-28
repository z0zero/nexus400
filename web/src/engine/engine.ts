/** The deterministic browser engine. Synchronous and in memory: one command runs at a time. */
import { type NormalisedState, type ScenarioContext, normalise } from './normalise'
import { CommandPipeline } from './pipeline'
import { type SeedOverrides, createCoreState } from './state'
import { EngineError } from './errors'
import type { CommandRequest, CommandResult, EngineState, FaultPoint } from './types'

export interface EngineOptions {
  readonly seedOverrides?: SeedOverrides
  /** Milliseconds since the epoch. Defaults to the wall clock; business dates never come from it. */
  readonly clock?: () => number
  readonly newCorrelationId?: () => string
}

export type EngineEvent =
  | { readonly type: 'command'; readonly result: CommandResult; readonly version: number }
  | { readonly type: 'reset' | 'restore'; readonly version: number }
  | { readonly type: 'fault'; readonly fault: FaultPoint | null; readonly version: number }

const SNAPSHOT_FORMAT = 'nexus400-simulation-1'

function randomCorrelationId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Posted journals and audit records stay frozen after a restore as well. */
function freezeHistory(state: EngineState): EngineState {
  for (const journal of state.journals) {
    journal.lines.forEach(Object.freeze)
    Object.freeze(journal.lines)
    Object.freeze(journal)
  }
  state.audit.forEach(Object.freeze)
  state.seals.forEach(Object.freeze)
  return state
}

export class SimulationEngine {
  private current: EngineState
  private pipeline: CommandPipeline
  private armed: FaultPoint | null = null
  private changes = 0
  private readonly listeners = new Set<(event: EngineEvent) => void>()

  private constructor(private readonly options: EngineOptions) {
    this.current = freezeHistory(createCoreState(options.seedOverrides))
    this.pipeline = this.createPipeline()
  }

  static fromCoreSeed(options: EngineOptions = {}): SimulationEngine {
    return new SimulationEngine(options)
  }

  /** Live state for the query functions. Read-only: it changes in place as commands run. */
  get state(): EngineState {
    return this.current
  }

  /** Increases with every command, reset, restore and fault change. Suits useSyncExternalStore. */
  get version(): number {
    return this.changes
  }

  get fault(): FaultPoint | null {
    return this.armed
  }

  execute(request: CommandRequest): CommandResult {
    const result = this.pipeline.execute(request)
    this.emit({ type: 'command', result, version: this.nextVersion() })
    return result
  }

  /** Back to the core seed, with new overrides or else the original ones. */
  reset(overrides: SeedOverrides | undefined = this.options.seedOverrides): void {
    this.replace(createCoreState(overrides), 'reset')
  }

  /** The complete state as JSON text, ready for sessionStorage. */
  snapshot(): string {
    return JSON.stringify({ format: SNAPSHOT_FORMAT, state: this.current })
  }

  /**
   * Replaces the state with a snapshot, like an engine start: an order that still waits for its rail
   * becomes IN_DOUBT. Throws when the text is not a snapshot of this engine.
   */
  restore(snapshot: string): void {
    const parsed = JSON.parse(snapshot) as { format?: unknown; state?: EngineState }
    if (parsed.format !== SNAPSHOT_FORMAT || !parsed.state) throw new TypeError('Not a Nexus400 simulation snapshot')
    this.replace(parsed.state, 'restore')
  }

  /** Arms a one-time sandbox fault, or disarms it with null. */
  setFault(point: FaultPoint | null): void {
    this.armed = point
    this.emit({ type: 'fault', fault: point, version: this.nextVersion() })
  }

  normalisedState(context: ScenarioContext): NormalisedState {
    return normalise(this.current, context)
  }

  subscribe(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private createPipeline(): CommandPipeline {
    return new CommandPipeline(this.current, {
      clock: this.options.clock ?? (() => Date.now()),
      newCorrelationId: this.options.newCorrelationId ?? randomCorrelationId,
      fault: (point) => {
        if (this.armed !== point) return
        this.armed = null
        throw new EngineError('FAULT_INJECTED', { detail: point })
      },
    })
  }

  private replace(state: EngineState, type: 'reset' | 'restore'): void {
    this.current = freezeHistory(state)
    this.pipeline = this.createPipeline()
    this.pipeline.recover()
    this.armed = null
    this.emit({ type, version: this.nextVersion() })
  }

  private nextVersion(): number {
    this.changes += 1
    return this.changes
  }

  private emit(event: EngineEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}
