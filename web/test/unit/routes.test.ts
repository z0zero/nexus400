import { describe, expect, it } from 'vitest'
import { AREAS, findRoute, MENU, ROUTES } from '@/app/routes'

const fromPath = (path: string) => path.replace(/:\w+/g, 'X1')

describe('route registry', () => {
  it('has no number, code or address twice', () => {
    const lists: unknown[][] = [ROUTES.map(({ code }) => code), ROUTES.map(({ path }) => path), ROUTES.flatMap(({ option }) => option ?? [])]
    for (const values of lists) expect(new Set(values).size).toBe(values.length)
  })

  it('shows only finished areas in the menu, in ascending order', () => {
    const ready = new Set(AREAS.filter((area) => area.ready).flatMap((area) => area.routes))
    expect(MENU.every(({ route }) => ready.has(route))).toBe(true)
    expect(MENU.map(({ option }) => option)).toEqual([...MENU.map(({ option }) => option)].sort((left, right) => left - right))
  })

  it('finds every address, with its parameters', () => {
    for (const route of ROUTES) expect(findRoute(fromPath(route.path))?.route.code).toBe(route.code)
    expect(findRoute('/journal/NX40019')?.params).toEqual({ reference: 'NX40019' })
    expect(findRoute('/nowhere')).toBeUndefined()
    // A lone percent sign is no valid escape and must not take the whole window down.
    expect(findRoute('/journal/%')?.params).toEqual({ reference: '%' })
  })

  it('loads every finished page', async () => {
    const pages = await Promise.all(AREAS.filter((area) => area.ready).flatMap((area) => area.routes.map((route) => route.load())))
    expect(pages.every((page) => typeof page.default === 'function')).toBe(true)
  })
})
