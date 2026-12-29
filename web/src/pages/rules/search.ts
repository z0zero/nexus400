import type { RuleHead } from '@/data/rules'
import { errorEntry } from '@/i18n/errors'
import type { Language } from '@/i18n/core'

export interface Wanted {
  /** Words in any order. Every one of them has to be found. */
  words?: string
  area?: string
  code?: string
  /** Message code such as NXB1106. */
  error?: string
}

const codesOf = (symbols: readonly string[]) => symbols.map((symbol) => errorEntry(symbol).code)

/** Everything a person may type to find this rule. */
function textsOf(rule: RuleHead, language: Language, nameOf: (code: string) => string): { title: string; all: string } {
  const messages = rule.errors.flatMap((symbol) => [symbol, errorEntry(symbol)[language]])
  const title = `${rule.id} ${rule.title[language]}`.toLowerCase()
  const all = [title, rule.what[language], ...rule.codes, ...rule.codes.map(nameOf), ...messages, ...codesOf([...rule.errors, ...rule.mentions]), ...rule.signs, ...rule.scenarios, ...rule.symbols, ...rule.operations]
  return { title, all: all.join(' ').toLowerCase() }
}

/** The rules that answer the question, best first: the name of the rule counts more than its text, the home of a message more than a mention. */
export function findRules(rules: readonly RuleHead[], { words = '', area, code, error }: Wanted, language: Language, nameOf: (code: string) => string): readonly RuleHead[] {
  const parts = words.toLowerCase().split(/\s+/).filter(Boolean)
  const scored = rules.flatMap((rule) => {
    if (area && rule.area !== area) return []
    if (code && !rule.codes.includes(code)) return []
    const home = error !== undefined && codesOf(rule.errors).includes(error)
    if (error && !home && !codesOf(rule.mentions).includes(error)) return []
    const { title, all } = textsOf(rule, language, nameOf)
    if (!parts.every((part) => all.includes(part))) return []
    const typedHome = codesOf(rule.errors).some((entry) => parts.includes(entry.toLowerCase()))
    const score = (home || typedHome ? 4 : 0) + (parts.length > 0 && parts.every((part) => title.includes(part)) ? 2 : 0) + (rule.id.toLowerCase() === words.trim().toLowerCase() ? 8 : 0)
    return [{ rule, score }]
  })
  return scored.sort((left, right) => right.score - left.score).map(({ rule }) => rule)
}
