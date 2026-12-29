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

/** A sheet of paper is as narrow as a phone, but it is read like a desk: it keeps the tables. */
export const NARROW = 'screen and (max-width: 720px)'
export const DRAWER = '(max-width: 999px)'
/** Wide enough for tables, too narrow for all their columns beside the menu and the section title. */
export const COMPACT = 'screen and (min-width: 721px) and (max-width: 1199px), print'
export const PAPER = 'print'
export const COMPARE = '(min-width: 1360px)'
