import { balanceIn, byCurrency, glAccount, type TrialBalance } from '@/data/books'
import { postingBranch, type Currency, type DraftLine } from '@/data/posting'
import type { PayloadOf } from '@/data/contract'
import { fill, type TextRef, type Values } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { ledger } from '@/i18n/ledger.id'
import { names } from '@/i18n/names.id'
import { formatMoneyWithSymbol, fromMinor, parseAmount, toMinor, type Decimal } from '@/lib/money'

/** Rules of GL_JOURNAL in SPEC section 5. The page explains with them what the engine would refuse. */

export const VAULT = '1010'
export const MAX_LINES = 500
export const MAX_NARRATIVE = 140

type Key = Parameters<typeof ledger.ref>[0]
export const message = (key: Key, values?: Values): TextRef => {
  const { en, id } = ledger.ref(key)
  return { en: fill(en, values), id: fill(id, values) }
}

const CLOSED = {
  customer: ['1200', '2010', '2020', '2030'],
  till: ['1020'],
  atm: ['1030'],
  interest: ['1210', '2100', '4020', '5010', '5020'],
  penalty: ['4030'],
  difference: ['4040', '5030'],
  exchange: ['1300', '1310'],
  interBranch: ['1900'],
  rail: ['2300', '2310'],
  equity: ['3010', '3020'],
} as const

/** Why a GL takes no manual journal, or undefined when it does. */
export function closedReason(gl: string): `closed.${keyof typeof CLOSED}` | undefined {
  const group = (Object.keys(CLOSED) as (keyof typeof CLOSED)[]).find((key) => (CLOSED[key] as readonly string[]).includes(gl))
  return group && `closed.${group}`
}

export interface EntryLineDraft {
  branch: string
  gl: string
  currency: string
  debit: string
  credit: string
}

export interface EntryDraft {
  narrative: string
  lines: readonly EntryLineDraft[]
}

export const emptyLine = (branch: string): EntryLineDraft => ({ branch, gl: '', currency: 'IDR', debit: '', credit: '' })

/** A line nobody has touched yet does not count and is not sent. */
export const isUsed = ({ gl, debit, credit }: EntryLineDraft): boolean => gl !== '' || debit.trim() !== '' || credit.trim() !== ''

const amountOf = ({ debit, credit, currency }: EntryLineDraft) => {
  const drCr = debit.trim() ? ('D' as const) : ('C' as const)
  return { drCr, parsed: parseAmount(drCr === 'D' ? debit : credit, currency) }
}

/** The lines whose amount can be read, for the running totals while the rest is still being typed. */
const readable = (lines: readonly EntryLineDraft[]) =>
  lines.flatMap((line, index) => {
    const { drCr, parsed } = amountOf(line)
    return parsed.ok ? [{ ...line, index, drCr, amount: parsed.value }] : []
  })

export interface CurrencyTotal {
  currency: string
  debit: Decimal
  credit: Decimal
  /** Debits less credits. */
  difference: Decimal
}

export function totalsOf(lines: readonly EntryLineDraft[]): CurrencyTotal[] {
  const sums = new Map<string, { D: bigint; C: bigint }>()
  for (const { currency, drCr, amount } of readable(lines)) {
    const sum = sums.get(currency) ?? { D: 0n, C: 0n }
    sum[drCr] += toMinor(amount)
    sums.set(currency, sum)
  }
  return [...sums].sort(([left], [right]) => byCurrency(left, right)).map(([currency, { D, C }]) => ({ currency, debit: fromMinor(D), credit: fromMinor(C), difference: fromMinor(D - C) }))
}

type PayloadLines = PayloadOf<'GL_JOURNAL'>['lines']

/** What is sent. The branch is the one chosen; the engine moves centralised accounts to the head office. */
export const payloadLines = (lines: readonly EntryLineDraft[]): PayloadLines =>
  readable(lines.filter(isUsed)).map(({ branch, gl, currency, drCr, amount }) => ({ branch, gl, currency: currency as Currency, drCr, amount }))

/** The journal those lines post. */
export const entryLines = (lines: PayloadLines): DraftLine[] => lines.map(({ branch, gl, currency, drCr, amount }) => ({ branch: postingBranch(gl, branch), gl, currency: currency as Currency, drCr, amount }))

export interface Problem {
  /** Id of the control to correct. */
  field: string
  text: TextRef
}

export const fieldId = (index: number, part: keyof EntryLineDraft): string => `line-${index}-${part}`
export const NARRATIVE = 'entry-narrative'

const branchName = (branch: string): TextRef => {
  const key = `branch.${branch}` as keyof typeof names.en
  return { en: names.en[key] ?? branch, id: names.id[key] ?? branch }
}

/** Fills a sentence whose values differ between the languages. */
const both = (key: Key, values: Values, translated: Record<string, TextRef>): TextRef => {
  const { en, id } = ledger.ref(key)
  const pick = (language: 'en' | 'id') => Object.fromEntries(Object.entries(translated).map(([name, text]) => [name, text[language]]))
  return { en: fill(en, { ...values, ...pick('en') }), id: fill(id, { ...values, ...pick('id') }) }
}

/** The first credit line that would take more cash out of a vault than it holds. */
function vaultProblem(lines: readonly EntryLineDraft[], books: readonly TrialBalance[]): Problem | undefined {
  const cash = readable(lines).filter(({ gl }) => gl === VAULT)
  for (const { index, branch, currency } of cash.filter(({ drCr }) => drCr === 'C')) {
    const taken = cash.filter((line) => line.branch === branch && line.currency === currency).reduce((sum, { drCr, amount }) => sum + (drCr === 'C' ? toMinor(amount) : -toMinor(amount)), 0n)
    const held = balanceIn(books, branch, VAULT, currency)
    if (taken <= 0n || taken <= held) continue
    return { field: fieldId(index, 'credit'), text: both('error.vault', { number: index + 1, amount: formatMoneyWithSymbol(fromMinor(held), currency) }, { branch: branchName(branch) }) }
  }
  return undefined
}

/** Checks that can be explained at a field, in the order of the page. The engine repeats them and has the last word. */
export function checkEntry({ narrative, lines }: EntryDraft, books: readonly TrialBalance[]): Problem[] {
  const problems: Problem[] = []
  const reason = narrative.trim()
  if (reason === '') problems.push({ field: NARRATIVE, text: message('error.narrative') })
  else if ([...reason].length > MAX_NARRATIVE) problems.push({ field: NARRATIVE, text: message('error.narrative.long') })
  const used = lines.map((line, index) => ({ line, index, number: index + 1 })).filter(({ line }) => isUsed(line))
  if (used.length < 2) {
    const first = lines.findIndex((line) => !isUsed(line))
    problems.push({ field: fieldId(Math.max(first, 0), 'gl'), text: message('error.lines') })
  }
  for (const { line, index, number } of used) {
    if (line.gl === '') problems.push({ field: fieldId(index, 'gl'), text: message('error.gl', { number }) })
    else if (!glAccount(line.gl)?.manual) problems.push({ field: fieldId(index, 'gl'), text: message('error.gl.closed', { number, gl: line.gl }) })
    const { drCr, parsed } = amountOf(line)
    const field = fieldId(index, line.credit.trim() && drCr === 'C' ? 'credit' : 'debit')
    if (!parsed.ok) problems.push({ field, text: parsed.problem === 'EMPTY' ? message('error.amount', { number }) : both('error.amount.bad', { number }, { problem: common.ref(`amount.${parsed.problem}`) }) })
  }
  if (problems.length > 0) return problems
  for (const { currency, difference } of totalsOf(lines)) {
    if (toMinor(difference) === 0n) continue
    const higher = toMinor(difference) > 0n
    const amount = formatMoneyWithSymbol(fromMinor(higher ? toMinor(difference) : -toMinor(difference)), currency)
    const index = lines.findLastIndex((line) => isUsed(line) && line.currency === currency)
    problems.push({ field: fieldId(index, higher ? 'credit' : 'debit'), text: message('error.unbalanced', { currency, amount }) })
  }
  const vault = vaultProblem(lines, books)
  return vault && problems.length === 0 ? [vault] : problems
}

export const STARTS = {
  tax: ['2200', '1130'],
  biller: ['2400', '1130'],
  expense: ['5900', '1130'],
} as const

/** A debit and a credit line for entries that recur, still without an amount. */
export const startLines = (start: keyof typeof STARTS, branch: string): EntryLineDraft[] => STARTS[start].map((gl) => ({ ...emptyLine(branch), gl }))
