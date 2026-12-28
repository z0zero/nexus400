import { useSyncExternalStore } from 'react'

/** Hash routes work on any static host and from a file on disk. */
export interface Location {
  path: string
  query: URLSearchParams
}

/**
 * How many pages of this visit lie behind the one on screen. Each history entry keeps its own number, so followed links
 * count as well, and the number is still right after a reload or after the browser's own back button.
 */
let depth: number | undefined
const numberOf = (): number | undefined => (window.history.state as { depth?: number } | null)?.depth
const stamp = (value: number): number => {
  window.history.replaceState({ depth: value }, '')
  return value
}

/** The page on screen before anything moves. Read on first use, because the engine loads this file without a window. */
const here = (): number => (depth ??= numberOf() ?? stamp(0))

/** A new entry has no number yet. A replaced one takes the number of the page it stands for. */
function arrive(replaced: boolean): void {
  const before = here()
  depth = numberOf() ?? stamp(replaced ? before : before + 1)
}

const subscribe = (listener: () => void) => {
  here()
  const arrived = () => {
    arrive(false)
    listener()
  }
  window.addEventListener('hashchange', arrived)
  return () => window.removeEventListener('hashchange', arrived)
}

export const currentHash = (): string => window.location.hash.replace(/^#/, '') || '/'

export function parseLocation(hash: string): Location {
  const [path = '/', query = ''] = hash.split('?', 2)
  return { path: path.replace(/(?<=.)\/+$/, '') || '/', query: new URLSearchParams(query) }
}

export const useHash = (): string => useSyncExternalStore(subscribe, currentHash)

export const useLocation = (): Location => parseLocation(useHash())

export const href = (path: string): string => `#${path}`

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === currentHash()) return
  here()
  if (options.replace) window.location.replace(href(path))
  else window.location.hash = path
  arrive(options.replace === true)
}

/** Goes back one step inside the app, or to the given page when this tab has no earlier step here. */
export function goBack(fallback: string): void {
  if (here() > 0) {
    depth = here() - 1
    window.history.back()
  } else navigate(fallback, { replace: true })
}

/** Filters and page numbers live in the address, so a filtered list can be linked and survives a reload. */
export function useQueryState(): [Readonly<Record<string, string>>, (changes: Readonly<Record<string, string | undefined>>) => void] {
  const { path, query } = useLocation()
  const update = (changes: Readonly<Record<string, string | undefined>>) => {
    const next = new URLSearchParams(query)
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value)
      else next.delete(name)
    }
    const text = next.toString()
    navigate(text ? `${path}?${text}` : path, { replace: true })
  }
  return [Object.fromEntries(query), update]
}

export type RouteParams = Readonly<Record<string, string>>

/** A mangled address, for example with a lone percent sign, leads to "not found" and not to an empty window. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** Matches '/journal/:reference' and returns the named parts. */
export function matchPath(pattern: string, path: string): RouteParams | undefined {
  const expected = pattern.split('/')
  const actual = path.split('/')
  if (expected.length !== actual.length) return undefined
  const params: Record<string, string> = {}
  for (const [index, part] of expected.entries()) {
    const value = actual[index]!
    if (part.startsWith(':') && value) params[part.slice(1)] = decoded(value)
    else if (part !== value) return undefined
  }
  return params
}
