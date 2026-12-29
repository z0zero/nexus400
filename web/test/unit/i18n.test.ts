import branches from '@contracts/catalog/branches.json'
import channels from '@contracts/catalog/channels.json'
import errors from '@contracts/catalog/errors.json'
import operations from '@contracts/catalog/operations.json'
import roles from '@contracts/catalog/roles.json'
import txnCodes from '@contracts/catalog/txn-codes.json'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fill, type Dictionary } from '@/i18n/core'
import { names } from '@/i18n/names.id'

const files = import.meta.glob<Record<string, Dictionary>>('../../src/i18n/*.id.ts', { eager: true })
const dictionaries = Object.entries(files).flatMap(([file, exports]) => Object.values(exports).map((dictionary): [string, Dictionary] => [file.split('/').at(-1)!, dictionary]))
const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)/g)].map((match) => match[1]))].sort()
const wordsOf = (text: string) => text.replace(/\{[^}]*\}/g, '').match(/\p{L}{2,}/gu) ?? []

/** Same spelling in both languages on purpose. */
const SHARED = new Set<string>([])

describe.each(dictionaries)('%s', (_file, { en, id }) => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(id).sort()).toEqual(Object.keys(en).sort())
  })

  it('uses the same placeholders', () => {
    for (const key of Object.keys(en)) expect([key, placeholders(id[key]!)]).toEqual([key, placeholders(en[key]!)])
  })

  it('has no sentence left in English', () => {
    const untranslated = Object.keys(en).filter((key) => en[key] === id[key] && wordsOf(en[key]!).length > 2 && !SHARED.has(key))
    expect(untranslated).toEqual([])
  })

  it('has no empty text, stray space or emoji', () => {
    for (const texts of [en, id]) for (const [key, text] of Object.entries(texts)) expect([key, text === text.trim() && text !== '' && !/\p{Extended_Pictographic}/u.test(text)]).toEqual([key, true])
  })
})

it('finds every dictionary', () => {
  expect(dictionaries.length).toBeGreaterThanOrEqual(10)
})

it('names every catalogue code', () => {
  const wanted = [
    ...roles.roles.map(({ code }) => `role.${code}`),
    ...branches.branches.map(({ code }) => `branch.${code}`),
    ...channels.channels.map(({ code }) => `channel.${code}`),
    ...txnCodes.txnCodes.map(({ code }) => `txn.${code}`),
    ...operations.operations.map(({ code }) => `op.${code}`),
  ]
  expect(wanted.filter((key) => !(key in names.en))).toEqual([])
})

it('has every error in both languages', () => {
  for (const { symbol, en, id } of errors.errors) expect([symbol, Boolean(en) && Boolean(id) && en !== id]).toEqual([symbol, true])
})

it('fills values and picks the plural word', () => {
  expect(fill('{count} {count|line|lines}', { count: 1 })).toBe('1 line')
  expect(fill('{count} {count|line|lines}', { count: 2 })).toBe('2 lines')
  expect(fill('{missing}', { count: 2 })).toBe('{missing}')
})

describe('first visit', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each([
    [['id-ID', 'en-US'], 'id'],
    [['nl-NL', 'id'], 'id'],
    [['en-GB', 'id-ID'], 'en'],
    [['ja-JP'], 'en'],
  ] as const)('starts in the language of the browser: %s', async (tags, language) => {
    localStorage.clear()
    vi.resetModules()
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(tags)
    const { languageStore } = await import('@/i18n/core')
    expect(languageStore.get()).toBe(language)
  })
})
