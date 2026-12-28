import { useSyncExternalStore } from 'react'

/** Hash routes work on any static host and from a file on disk. */
export interface Location {
  path: string
  query: URLSearchParams
}

const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

export const currentHash = (): string => window.location.hash.replace(/^#/, '') || '/'

export function parseLocation(hash: string): Location {
  const [path = '/', query = ''] = hash.split('?', 2)
  return { path: path.replace(/(?<=.)\/+$/, '') || '/', query: new URLSearchParams(query) }
}

export const useHash = (): string => useSyncExternalStore(subscribe, currentHash)

export const useLocation = (): Location => parseLocation(useHash())

export const href = (path: string): string => `#${path}`

let steps = 0

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === currentHash()) return
  if (options.replace) window.location.replace(href(path))
  else {
    steps += 1
    window.location.hash = path
  }
}

/** Goes back one step inside the app, or to the given page when this tab has no earlier step here. */
export function goBack(fallback: string): void {
  if (steps > 0) {
    steps -= 1
    window.history.back()
  } else navigate(fallback, { replace: true })
}

export type RouteParams = Readonly<Record<string, string>>

/** Matches '/journal/:reference' and returns the named parts. */
export function matchPath(pattern: string, path: string): RouteParams | undefined {
  const expected = pattern.split('/')
  const actual = path.split('/')
  if (expected.length !== actual.length) return undefined
  const params: Record<string, string> = {}
  for (const [index, part] of expected.entries()) {
    const value = actual[index]!
    if (part.startsWith(':') && value) params[part.slice(1)] = decodeURIComponent(value)
    else if (part !== value) return undefined
  }
  return params
}
