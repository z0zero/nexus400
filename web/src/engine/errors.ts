import errorFile from '@contracts/catalog/errors.json'

export interface ErrorDefinition {
  readonly code: string
  readonly symbol: string
  readonly http: number
  readonly en: string
  readonly id: string
}

export const errorCatalogue: ReadonlyMap<string, ErrorDefinition> = new Map(
  errorFile.errors.map((entry) => [entry.symbol, entry]),
)

/** A refusal or failure with a catalogue symbol. Anything else thrown is an internal error. */
export class EngineError extends Error {
  readonly symbol: string
  readonly field: string | null
  readonly detail: string | null

  constructor(symbol: string, options: { field?: string; detail?: string } = {}) {
    super(errorCatalogue.get(symbol)?.en ?? symbol)
    this.name = 'EngineError'
    this.symbol = symbol
    this.field = options.field ?? null
    this.detail = options.detail ?? null
  }

  /** Server-side failures are FAILED, everything the caller can correct is REJECTED. */
  get status(): 'REJECTED' | 'FAILED' {
    return (errorCatalogue.get(this.symbol)?.http ?? 500) >= 500 ? 'FAILED' : 'REJECTED'
  }
}

export function reject(symbol: string, options: { field?: string; detail?: string } = {}): never {
  throw new EngineError(symbol, options)
}
