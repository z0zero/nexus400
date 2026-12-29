import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ruleOf, type RuleArea, type RuleIndex } from '@/data/rules'
import index from '@/data/generated/rules/index.json'
import { translate } from '@/i18n/core'
import { errorEntry } from '@/i18n/errors'
import { rules } from '@/i18n/rules.id'
import { scenarios } from '@/i18n/scenarios.id'
import { formatDecimal } from '@/lib/money'
import { writeTerms } from '@/pages/rules/Example'
import { highlight, languageOf } from '@/pages/rules/highlight'
import { findRules } from '@/pages/rules/search'
import { openApp, setWidth } from '../support/app'

const { rules: heads, areas } = index as RuleIndex
const parts = import.meta.glob<{ default: RuleArea }>('../../src/data/generated/rules/area-*.json', { eager: true })
const pages = import.meta.glob<string>('../../src/{pages,ui}/**/*.{ts,tsx}', { eager: true, query: '?raw', import: 'default' })
const areaOf = (area: string) => Object.entries(parts).find(([file]) => file.endsWith(`area-${area}.json`))![1].default
const en = (key: keyof typeof rules.en & string, values = {}) => translate(rules, 'en', key, values)
const idsOf = (found: readonly { id: string }[]) => found.map(({ id }) => id)
const find = (wanted: Parameters<typeof findRules>[1], language: 'en' | 'id' = 'en') => idsOf(findRules(heads, wanted, language, (code) => (code === 'TRF' ? 'Internal transfer' : code)))

describe('search', () => {
  it('finds the home of a message code before the rules that only mention it', () => {
    const found = find({ words: 'nxb1106' })
    expect(found[0]).toBe('ACC-FUNDS')
    expect(find({ error: 'NXB1106' })[0]).toBe('ACC-FUNDS')
    expect(found.length).toBeGreaterThan(1)
  })

  it('finds a rule by its id, its scenario, a program and words of either language', () => {
    expect(find({ words: 'post-trf' })[0]).toBe('POST-TRF')
    expect(find({ words: 'SC-057' })).toContain('CMD-ATOMIC')
    expect(find({ words: 'nxInterestTax' })).toEqual(['INT-TAX'])
    expect(find({ words: 'pajak bunga' }, 'id')).toContain('INT-TAX')
    expect(find({ words: 'pajak bunga' }, 'en')).toEqual([])
  })

  it('combines words and filters', () => {
    expect(find({ code: 'TRF' })).toContain('POST-TRF')
    expect(find({ area: 'loan' })).toEqual(idsOf(heads.filter(({ area }) => area === 'loan')))
    expect(find({ area: 'loan', words: 'interest rounding tax fee nothing' })).toEqual([])
  })
})

describe('index', () => {
  it('knows the area, the scenarios and the body of every rule', () => {
    for (const { id, area, scenarios: proofs } of heads) {
      expect(areas).toContain(area)
      const { rules: bodies, sources } = areaOf(area)
      const body = bodies[id]!
      expect(proofs.filter((proof) => !(proof in scenarios.en))).toEqual([])
      for (const engine of ['rpg', 'java', 'ts'] as const) expect(body.code[engine].filter((key) => !sources[key])).toEqual([])
      // An engine without code of its own has to say why.
      for (const engine of ['rpg', 'java', 'ts'] as const) if (body.code[engine].length === 0) expect([id, engine, Boolean(body.notes.en?.[engine])]).toEqual([id, engine, true])
    }
  })

  it('has a text for every area, fault and function it uses', () => {
    const wanted = new Set(areas.flatMap((area) => [`area.${area}`, `area.${area}.about`]))
    for (const { id, area } of heads) {
      const { example } = areaOf(area).rules[id]!
      for (const { fault } of example?.steps ?? []) if (fault) wanted.add(`example.fault.${fault}`)
      for (const { terms } of example?.work ?? []) for (const term of terms) if (/^[a-z]/.test(term)) wanted.add(`work.${term}`)
    }
    expect([...wanted].filter((key) => !(key in rules.en))).toEqual([])
  })

  it('leads from codes, messages, checks and flags to a rule that exists', () => {
    const signs = [{ code: 'TRF' }, { error: 'INSUFFICIENT_FUNDS' }, { check: 'TILL' }, { flag: 'R02_STRUCTURING' }]
    expect(signs.map(ruleOf)).toEqual(['POST-TRF', 'ACC-FUNDS', 'REC-TILL', 'RISK-STRUCTURING'])
    expect(ruleOf({ code: 'OPN' })).toBeUndefined()
  })

  it('has every rule that a page names by hand', () => {
    const families = new Set(heads.map(({ id }) => id.split('-')[0]))
    const named = Object.values(pages).flatMap((source) => [...source.matchAll(/['"/]([A-Z]+)(-[A-Z][A-Z0-9-]*)['"?]/g)].filter(([, family]) => families.has(family)).map(([, family, rest]) => `${family}${rest}`))
    expect(named.length).toBeGreaterThan(40)
    expect(named.filter((id) => !heads.some((head) => head.id === id))).toEqual([])
  })

  it('keeps every example journal in balance', () => {
    for (const { id, area } of heads) {
      const lines = areaOf(area).rules[id]!.example?.journal?.lines ?? []
      const net = new Map<string, bigint>()
      for (const { currency, drCr, amount } of lines) net.set(currency, (net.get(currency) ?? 0n) + (drCr === 'D' ? 1n : -1n) * BigInt(amount.replace('.', '')))
      expect([id, [...net.values()].every((value) => value === 0n)]).toEqual([id, true])
    }
  })
})

describe('source text', () => {
  const kindsOf = (text: string, file: string) => highlight(text, file).flatMap(({ pieces }) => pieces.filter(({ kind }) => kind !== 'plain').map(({ kind, text: part }) => `${kind} ${part}`))

  it('tells keywords, strings and comments apart in each language', () => {
    expect(kindsOf("DCL-S total int(10); // it's\n  exec sql select sum(x) into :total from TILL;\nfrom = 'a';", 'a.sqlrpgle')).toEqual(['keyword DCL-S', "comment // it's", 'keyword exec', 'keyword sql', 'keyword select', 'keyword into', 'keyword from', "string 'a'"])
    expect(kindsOf('/** one\n * two */\nreturn "a // b";', 'A.java')).toEqual(['comment /** one', 'comment  * two */', 'keyword return', 'string "a // b"'])
    expect(kindsOf('const from = `a ${b}`', 'a.ts')).toEqual(['keyword const', 'string `a ${b}`'])
    expect(kindsOf('create trigger t -- why', 'a.sqltrg')).toEqual(['keyword create', 'keyword trigger', 'comment -- why'])
  })

  it('keeps every character of every excerpt', () => {
    for (const { default: part } of Object.values(parts))
      for (const { file, text, start, end } of Object.values(part.sources)) {
        const lines = highlight(text, file)
        expect(lines).toHaveLength(end - start + 1)
        const bare = (value: string) => value.replace(/^[ ]+/gm, '')
        expect(bare(lines.map(({ pieces }) => pieces.map((piece) => piece.text).join('')).join('\n'))).toBe(bare(text))
      }
  })

  it('knows the language by the ending', () => {
    expect(['x.rpgle', 'x.sqlrpgle', 'x.java', 'x.ts', 'x.sqltrg', 'x.sql'].map(languageOf)).toEqual(['rpg', 'rpg', 'java', 'ts', 'sql', 'sql'])
  })
})

it('writes a calculation as a person does', () => {
  const word = (name: string) => en(`work.${name}` as 'work.round')
  expect(writeTerms(['round', '(', '1233', '*', '10', '/', '100', ')'], word)).toBe('round(1.233 \u00d7 10 / 100)')
  expect(writeTerms(['round6', '(', '0.5', '-', '(', '1', '+', '2', ')', ')'], word)).toBe('round to 6 decimals (0,5 \u2212 (1 + 2))')
  expect(writeTerms(['annuity', '(', '1000', ',', '1.5', ')'], word)).toBe('annuity(1.000; 1,5)')
})

describe('pages', () => {
  it('leads from a word to the rule and shows the figures of its scenario', async () => {
    const { user } = openApp('/rules')
    await user.type(await screen.findByRole('searchbox', { name: en('search') }), 'nxInterestTax')
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Tax on deposit interest' })).toBeInTheDocument()
    const example = await screen.findByRole('region', { name: en('example') })
    const { work, journal } = areaOf('interest').rules['INT-TAX']!.example!
    const tax = formatDecimal(work![0]!.result, 0)
    expect(within(example).getByText(tax, { selector: 'strong' })).toBeInTheDocument()
    expect(journal!.lines.some(({ amount }) => formatDecimal(amount, 0) === tax)).toBe(true)
  })

  it('narrows by area and clears again', async () => {
    const { user } = openApp('/rules')
    await user.click(await screen.findByRole('link', { name: en('area.loan') }))
    const results = await screen.findByRole('region', { name: en('area.loan') })
    expect(within(results).getAllByRole('listitem')).toHaveLength(heads.filter(({ area }) => area === 'loan').length)
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByRole('region', { name: en('questions') })).toBeInTheDocument()
  })

  it('says when nothing matches and when the address names no rule', async () => {
    openApp('/rules?q=zzz')
    expect(await screen.findByRole('heading', { name: en('empty.title') })).toBeInTheDocument()
    window.location.hash = '/rules/NOPE'
    expect(await screen.findByRole('heading', { name: en('missing') })).toBeInTheDocument()
  })

  it('shows the RPG first with its status, and the other engines in tabs on a narrow screen', async () => {
    setWidth(390)
    const { user } = openApp('/rules/POST-TRF')
    expect(await screen.findByRole('heading', { level: 1, name: 'Internal transfer' })).toBeInTheDocument()
    await user.click(await screen.findByRole('radio', { name: en('view.developer') }))
    const { code, spec } = areaOf('posting').rules['POST-TRF']!
    const rpg = areaOf('posting').sources[code.rpg[0]!]!
    const panel = await screen.findByRole('tabpanel')
    expect(within(panel).getByText(en('engine.rpg.status'))).toBeInTheDocument()
    expect(panel).toHaveTextContent(`${rpg.file}, ${en('excerpt.lines', { start: rpg.start, end: rpg.end })}`)
    expect(screen.getByText(en('contract.place', { ...spec[0]! }))).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: en('engine.java') }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('InternalTransferHandler.java')
    expect(screen.queryByText(en('engine.rpg.status'))).not.toBeInTheDocument()
  })

  it('puts the three engines side by side on a wide screen, and F9 turns back to the banker', async () => {
    setWidth(1440)
    const { user } = openApp('/rules/POST-TRF?view=developer')
    for (const engine of ['rpg', 'java', 'ts'] as const) expect(await screen.findByRole('region', { name: en(`engine.${engine}.long`) })).toBeInTheDocument()
    await user.keyboard('{F9}')
    expect(await screen.findByRole('region', { name: en('why') })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/rules/POST-TRF')
  })

  it('names the architecture decision a rule follows from', async () => {
    openApp('/rules/CMD-LOCK-ORDER')
    expect(await screen.findByRole('link', { name: en('why.decision', { number: '0007' }) })).toHaveAttribute('href', '#/architecture/decisions/0007')
  })

  it('leads from a journal to its rule', async () => {
    const { client } = openApp('/')
    const { items } = await client.read('journals', { size: 100 })
    const { reference, txnCode } = items.find((row) => row.txnCode !== 'OPN')!
    window.location.hash = `/journal/${reference}`
    const rule = ruleOf({ code: txnCode })!
    expect(await screen.findByRole('link', { name: rule })).toHaveAttribute('href', `#/rules/${rule}`)
  })
})

it('gives every message of the catalogue a code to search for', () => {
  for (const { errors } of heads) for (const symbol of errors) expect(errorEntry(symbol).symbol).toBe(symbol)
})
