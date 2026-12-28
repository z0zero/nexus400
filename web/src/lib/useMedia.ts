import { useCallback, useSyncExternalStore } from 'react'

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const list = window.matchMedia?.(query)
      list?.addEventListener('change', listener)
      return () => list?.removeEventListener('change', listener)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false)
}

export const NARROW = '(max-width: 720px)'
export const DRAWER = '(max-width: 999px)'
/** Wide enough for tables, too narrow for all their columns beside the menu and the section title. */
export const COMPACT = '(min-width: 721px) and (max-width: 1199px)'
export const COMPARE = '(min-width: 1360px)'
