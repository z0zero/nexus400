import { useEffect } from 'react'
import type { TextRef } from '@/i18n/core'
import { createStore, useStore } from '@/lib/store'
import { ClientFailure } from './client'
import links from './generated/rules/links.json'
import type { QueryState } from './query'

/** The rule index, written by tools/rules/build-index.mjs from the contract and the real sources. */
export type Engine = 'rpg' | 'java' | 'ts'

export interface RuleHead {
  id: string
  area: string
  title: TextRef
  what: TextRef
  /** Paragraphs of the specification, such as 6. */
  sections: readonly string[]
  /** Transaction codes, message symbols and operations this rule belongs to. */
  codes: readonly string[]
  errors: readonly string[]
  /** Message symbols its paragraph names, although another rule is their home. */
  mentions: readonly string[]
  operations: readonly string[]
  /** Reconciliation checks and risk flags. */
  signs: readonly string[]
  symbols: readonly string[]
  scenarios: readonly string[]
}

export interface RuleIndex {
  areas: readonly string[]
  rules: readonly RuleHead[]
  scenarios: Readonly<Record<string, TextRef>>
}

export interface Passage {
  section: string
  title: string
  line: number
  before: string
  text: string
  after: string
  cells?: readonly string[]
}

export interface ExampleStep {
  id: string
  operation: string
  actor: string
  channel: string
  amount?: string
  currency?: string
  repeat?: number
  fault?: string
  status?: string
  error?: string | null
  replayed?: boolean
  /** Answers of a repeated step, such as REJECTED:INSUFFICIENT_FUNDS with 90. */
  counts?: Readonly<Record<string, number>>
}

export interface ExampleLine {
  branch: string
  gl: string
  accountNo: string | null
  currency: string
  drCr: 'D' | 'C'
  amount: string
}

export interface Example {
  scenario: string
  steps: readonly ExampleStep[]
  journal?: { txnCode: string; businessDate: string; lines: readonly ExampleLine[] }
  gl?: readonly { branch: string; gl: string; currency: string; balance: string }[]
  /** Calculations in the order of the texts in work. The build proved each result against the scenario. */
  work?: readonly { terms: readonly string[]; result: string }[]
}

export interface RuleBody {
  why: TextRef
  /** Architecture decisions this rule follows from. */
  decisions: readonly string[]
  work: Readonly<Record<'en' | 'id', readonly string[]>>
  notes: Partial<Readonly<Record<'en' | 'id', Partial<Readonly<Record<Engine, string>>>>>>
  spec: readonly Passage[]
  code: Readonly<Record<Engine, readonly string[]>>
  example: Example | null
}

export interface Source {
  file: string
  symbol: string
  start: number
  end: number
  text: string
}

export interface RuleArea {
  rules: Readonly<Record<string, RuleBody>>
  sources: Readonly<Record<string, Source>>
}

const files = import.meta.glob<{ default: unknown }>('./generated/rules/{index,decisions,area-*}.json')

/** Parts that arrived, and parts that could not be loaded. They stay for the visit, because a build never changes. */
const parts = createStore<Readonly<Record<string, { data: unknown } | 'FAILED'>>>({})
const asked = new Set<string>()

async function load(name: string): Promise<void> {
  asked.add(name)
  const part = await files[`./generated/rules/${name}.json`]?.().then(({ default: data }) => ({ data }), () => undefined)
  if (!part) asked.delete(name)
  parts.set((before) => ({ ...before, [name]: part ?? 'FAILED' }))
}

/** A part of the generated index. It comes with the site as a file of its own, so only its readers load it. */
function useGenerated<T>(name: string): QueryState<T> & { reload: () => Promise<void> } {
  const part = useStore(parts)[name]
  useEffect(() => {
    if (!asked.has(name)) void load(name)
  }, [name])
  const failed = part === 'FAILED'
  return { data: failed ? undefined : (part?.data as T | undefined), failure: failed ? new ClientFailure('OFFLINE') : undefined, fetching: part === undefined, reload: () => load(name) }
}

/** A record of docs/adr. Its paragraphs are English, the title and the sentence about it exist in both languages. */
export interface Decision {
  number: string
  title: TextRef
  about: TextRef
  file: string
  status: string
  context: readonly string[]
  decision: readonly string[]
  consequences: readonly string[]
  rules: readonly string[]
}

export const useDecisions = () => useGenerated<{ decisions: readonly Decision[] }>('decisions')
export const useRuleIndex = () => useGenerated<RuleIndex>('index')
export const useRuleArea = (area: string) => useGenerated<RuleArea>(`area-${area}`)

/** What a page knows when it wants to show the rule behind something. */
export interface RuleSign {
  code?: string
  error?: string
  check?: string
  flag?: string
}

const find = (table: Readonly<Record<string, string>>, name: string | undefined) => (name === undefined ? undefined : table[name])

/** The id of the rule that is the home of a transaction code, a message, a reconciliation check or a risk flag. */
export const ruleOf = ({ code, error, check, flag }: RuleSign): string | undefined => find(links.codes, code) ?? find(links.errors, error) ?? find(links.checks, check) ?? find(links.flags, flag)
