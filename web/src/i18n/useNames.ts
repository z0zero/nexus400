import { useCallback } from 'react'
import { useLanguage } from './core'
import { names } from './names.id'

type Kind = 'role' | 'branch' | 'channel' | 'day' | 'batch' | 'restriction' | 'customerType' | 'risk' | 'txn' | 'op' | 'product' | 'gl'

/** Translates a catalogue code. An unknown code is shown as it is, so that new data stays visible. */
export function useNames(): (kind: Kind, code: string) => string {
  const language = useLanguage()
  return useCallback((kind, code) => (names[language] as Record<string, string>)[`${kind}.${code}`] ?? code, [language])
}
