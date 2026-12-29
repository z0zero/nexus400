import { describe, expect, it } from 'vitest'
import { findRoute, MENU, ROUTES } from '@/app/routes'
import { purposes } from '@/i18n/purposes.id'

const fromPath = (path: string) => path.replace(/:\w+/g, 'X1')

describe('route registry', () => {
  it('has no number, code or address twice', () => {
    const lists: unknown[][] = [ROUTES.map(({ code }) => code), ROUTES.map(({ path }) => path), ROUTES.flatMap(({ option }) => option ?? [])]
    for (const values of lists) expect(new Set(values).size).toBe(values.length)
  })

  it('shows the menu in ascending order', () => {
    expect(MENU.map(({ option }) => option)).toEqual([...MENU.map(({ option }) => option)].sort((left, right) => left - right))
  })

  it('finds every address, with its parameters', () => {
    for (const route of ROUTES) expect(findRoute(fromPath(route.path))?.route.code).toBe(route.code)
    expect(findRoute('/journal/NX40019')?.params).toEqual({ reference: 'NX40019' })
    expect(findRoute('/nowhere')).toBeUndefined()
    // A lone percent sign is no valid escape and must not take the whole window down.
    expect(findRoute('/journal/%')?.params).toEqual({ reference: '%' })
  })

  it('knows a purpose for exactly the pages that a role can be refused', () => {
    const restricted = ROUTES.filter(({ permissions }) => permissions.length > 0).map(({ code }) => code)
    expect(Object.keys(purposes.en).sort()).toEqual(restricted.sort())
  })

  it('loads every page', async () => {
    const pages = await Promise.all(ROUTES.map((route) => route.load()))
    expect(pages.every((page) => typeof page.default === 'function')).toBe(true)
  })
})
