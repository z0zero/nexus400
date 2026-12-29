import catalogue from '@contracts/catalog/errors.json'
import type { TextRef } from './core'

/** Message texts come from the shared error catalogue, so every engine and both interfaces say the same thing. */
interface CatalogueError {
  code: string
  symbol: string
  http: number
  en: string
  id: string
}

const bySymbol = new Map<string, CatalogueError>(catalogue.errors.map((error) => [error.symbol, error]))

export function errorEntry(symbol: string): CatalogueError {
  return bySymbol.get(symbol) ?? bySymbol.get('INTERNAL_ERROR')!
}

export const errorText = (symbol: string): TextRef => {
  const { en, id } = errorEntry(symbol)
  return { en, id }
}

export const symbolOfCode = (code: string): string | undefined => catalogue.errors.find((error) => error.code === code)?.symbol

/** The audit trail stores the message identifier, not the symbol. */
export function errorTextOfCode(code: string): TextRef {
  const entry = catalogue.errors.find((error) => error.code === code)
  return entry ? { en: entry.en, id: entry.id } : { en: code, id: code }
}
