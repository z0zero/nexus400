import { readFileSync } from 'node:fs'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import decisionFile from '@/data/generated/rules/decisions.json'
import index from '@/data/generated/rules/index.json'
import type { Decision } from '@/data/rules'
import { architecture } from '@/i18n/architecture.id'
import { translate } from '@/i18n/core'
import { FLOWS } from '@/pages/architecture/flows'
import { BOUNDARIES, EDGES, FAILURES, PARTS, PATHS } from '@/pages/architecture/parts'
import { EXPERIMENT_IDS } from '@/pages/lab/experiments'
import { openApp, setWidth } from '../support/app'

const decisions: readonly Decision[] = decisionFile.decisions
const en = (key: keyof typeof architecture.en & string, values = {}) => translate(architecture, 'en', key, values)

describe('declarations', () => {
  it('name rules, decisions and experiments that exist', () => {
    const rules = [...Object.values(PARTS).flatMap((part) => part.rules), ...[...BOUNDARIES, ...FAILURES].map(({ rule }) => rule), ...Object.values(FLOWS).flatMap((stages) => stages.flatMap(({ steps }) => steps.map(({ rule }) => rule)))].filter((rule) => rule !== undefined)
    expect(rules.filter((id) => !index.rules.some((rule) => rule.id === id))).toEqual([])
    const numbers = [...Object.values(PARTS).flatMap((part) => part.decisions), ...[...BOUNDARIES, ...FAILURES].map(({ decision }) => decision)].filter((number) => number !== undefined)
    expect(numbers.filter((number) => !decisions.some((decision) => decision.number === number))).toEqual([])
    expect(FAILURES.flatMap(({ experiment }) => experiment ?? []).filter((id) => !(EXPERIMENT_IDS as readonly string[]).includes(id))).toEqual([])
  })

  it('show every decision as accepted, which is what the page says', () => {
    expect(decisions.filter(({ status }) => status !== 'accepted')).toEqual([])
  })

  it('lead every command from the page to the data of its engine without a gap', () => {
    for (const edges of Object.values(PATHS)) {
      expect(EDGES[edges[0]!][0]).toBe('web')
      edges.slice(1).forEach((edge, at) => expect(EDGES[edge][0]).toBe(EDGES[edges[at]!][1]))
    }
  })

  it('ask the payment network between two commits, never inside a transaction', () => {
    const shape = FLOWS.external.map(({ commit, steps }) => [commit ?? 'none', steps.some(({ id }) => id === 'ask')])
    expect(shape).toEqual([['none', false], ['first', false], ['none', true], ['second', false], ['none', false]])
  })
})

describe('pages', () => {
  it('shows the part that is chosen in the diagram and keeps it in the address', async () => {
    setWidth(1440)
    const { user } = openApp('/architecture')
    const diagram = await screen.findByRole('group', { name: en('diagram') })
    expect(within(diagram).getAllByRole('link')).toHaveLength(Object.keys(PARTS).length)
    expect(screen.getByText(en('part.contract.about'))).toBeInTheDocument()
    const rpg = within(diagram).getByRole('link', { name: new RegExp(en('part.rpg')) })
    await user.click(rpg) // the browser test chooses a part with the keyboard
    expect(await screen.findByText(en('part.rpg.about'))).toBeInTheDocument()
    expect(rpg).toHaveAttribute('aria-current', 'true')
    expect(window.location.hash).toBe('#/architecture?part=rpg')
    // What waits for an IBM i says so beside its name.
    expect(screen.getAllByText(en('pending')).length).toBeGreaterThan(1)
  })

  it('says the diagram in words, connection by connection', async () => {
    setWidth(1440)
    openApp('/architecture')
    await screen.findByRole('group', { name: en('diagram') })
    const words = screen.getByText(en('diagram.words')).closest('details')!
    for (const [edge, [from, to]] of Object.entries(EDGES)) expect(words).toHaveTextContent(en('diagram.edge', { from: en(`part.${from}`), to: en(`part.${to}`), what: en(`edge.${edge}` as 'edge.web-ts') }))
  })

  it('names the protocol that the pages and the server speak', () => {
    const nginx = readFileSync('../deploy/web/nginx.conf', 'utf8')
    expect(nginx).toMatch(/set \$server http:/)
    expect(nginx).not.toMatch(/https:|ssl/)
    expect([architecture.en['edge.web-api'], architecture.id['edge.web-api']]).toEqual(['HTTP, JSON', 'HTTP, JSON'])
  })

  it('shows the way of a command engine by engine on a narrow screen', async () => {
    setWidth(320)
    const { user } = openApp('/architecture')
    await user.click(await screen.findByRole('tab', { name: en('path.rpg') }))
    const panel = screen.getByRole('tabpanel')
    const names = within(panel).getAllByText(/./, { selector: 'strong' }).map((element) => element.textContent)
    expect(names).toEqual(['part.web', 'part.api', 'part.rpg', 'part.db2', 'part.screens'].map((key) => en(key as 'part.web')))
    expect(screen.queryByRole('group', { name: en('diagram') })).not.toBeInTheDocument()
  })

  it('shows one commit inside the bank and two on the way to another bank', async () => {
    const { user } = openApp('/architecture')
    expect(await screen.findByText(en('commit.first'))).toBeInTheDocument()
    expect(screen.queryByText(en('commit.second'))).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: en('flow.external') }))
    expect(screen.getByText(en('commit.first'))).toBeInTheDocument()
    expect(screen.getByText(en('commit.second'))).toBeInTheDocument()
    expect(screen.getByText(en('step.ask')).closest('ol')).toHaveAttribute('start', '9')
  })

  it('leads from the page to a decision and from there to its rules', async () => {
    const { user } = openApp('/architecture')
    const { title, rules, consequences } = decisions.find(({ number }) => number === '0007')!
    await user.click(await screen.findByRole('link', { name: title.en }))
    expect(await screen.findByRole('heading', { level: 1, name: title.en })).toBeInTheDocument()
    // The page sets names between backticks as code.
    expect(screen.getAllByRole('listitem').map(({ textContent }) => textContent)).toContain(consequences[0]!.replaceAll('`', ''))
    const name = index.rules.find(({ id }) => id === rules[0])!.title.en
    expect(await screen.findByRole('link', { name })).toHaveAttribute('href', `#/rules/${rules[0]}`)
  })

  it('says when there is no decision with the number', async () => {
    openApp('/architecture/decisions/9999')
    expect(await screen.findByRole('heading', { name: en('decision.missing') })).toBeInTheDocument()
  })
})
