import { useMemo, useSyncExternalStore } from 'react'
import { feeOf } from '@/data/catalog'
import type { BankClient } from '@/data/client'
import type { Account } from '@/data/contract'
import { useBank } from '@/data/context'
import type { QueryCache, QueryState } from '@/data/query'
import type { TextRef } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { payments as words } from '@/i18n/payments.id'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { add, fromMinor, toMinor, type Decimal } from '@/lib/money'
import { accountProblem, amountOf, amountProblem, isTransactional, messageOf } from '@/ui/posting/checks'

/** Payroll lines in one request, SPEC section 5. */
export const MAX_LINES = 500

export interface PayrollDraft {
  from: string
  batch: string
  /** Total on the letter of the employer, compared with the sum of the lines. */
  control: string
  /** One employee per line: account, name if known, amount. Typed, pasted and loaded text all end up here. */
  lines: string
}
export const EMPTY_PAYROLL: PayrollDraft = { from: '', batch: '', control: '', lines: '' }

export interface PayrollLine {
  /** Line in the text, counted from 1, so that it can be found again. */
  no: number
  accountNo: string
  /** Name in the file, if it has a column for it. */
  name: string
  amountText: string
  amount: Decimal | undefined
  /** A number stands where a name belongs, so the last cell may be only the decimals of the amount. */
  unclear: boolean
}

/** Splits one line at the separator it uses. A quoted cell may contain that separator. */
function cellsOf(line: string): readonly string[] {
  const separator = [';', '\t'].find((candidate) => line.includes(candidate)) ?? ','
  const cells: string[] = ['']
  let quoted = false
  for (const character of line) {
    if (character === '"') quoted = !quoted
    else if (character === separator && !quoted) cells.push('')
    else cells[cells.length - 1] += character
  }
  return cells.map((cell) => cell.trim())
}

/** Reads the lines. Blank lines are skipped, and a first line without any digit is taken for the column titles. */
export function parsePayroll(text: string): readonly PayrollLine[] {
  const lines: PayrollLine[] = []
  let first = true
  for (const [index, line] of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).entries()) {
    if (!line.trim()) continue
    const title = first && !/\d/.test(line)
    first = false
    if (title) continue
    const cells = cellsOf(line)
    const amountText = cells.length > 1 ? cells.at(-1)! : ''
    const unclear = cells.slice(1, -1).some((cell) => cell !== '' && !/\p{L}/u.test(cell))
    lines.push({ no: index + 1, accountNo: digitsOnly(cells[0] ?? ''), name: cells.length > 2 ? cells[1]! : '', amountText, amount: unclear ? undefined : amountOf(amountText), unclear })
  }
  return lines
}

export interface CheckedLine extends PayrollLine {
  account: Account | undefined
  /** The bank has not said yet whether the account exists. */
  waiting: boolean
  problem: TextRef | undefined
  /** Worth a look, but no reason to stop. */
  hint: TextRef | undefined
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** One line against the account it names. The order of the checks is the order in which a clerk would correct them. */
function problemOf({ accountNo, amountText, unclear }: PayrollLine, account: Account | undefined, from: string): TextRef | undefined {
  if (!accountNo) return words.ref('line.noAccount')
  if (!amountText && accountNo.length > 12) return words.ref('line.format') // both numbers ran together
  if (unclear) return words.ref('line.columns')
  if (accountNo === digitsOnly(from)) return errorText('SAME_ACCOUNT')
  if (!account || !isTransactional(account)) return words.ref('line.unknown')
  return accountProblem(formatAccountNo(accountNo), account, 'CREDIT') ?? (amountText ? amountProblem(amountText) : words.ref('line.noAmount'))
}

export function checkLines(lines: readonly PayrollLine[], from: string, find: (accountNo: string) => QueryState<Account>): readonly CheckedLine[] {
  const seen = new Map<string, number>()
  return lines.map((line) => {
    const { data: account, fetching, failure } = find(line.accountNo)
    const earlier = seen.get(line.accountNo)
    if (earlier === undefined) seen.set(line.accountNo, line.no)
    const waiting = line.accountNo.length === 12 && account === undefined && (fetching || (failure !== undefined && failure.kind !== 'NOT_FOUND'))
    const problem = waiting ? undefined : problemOf(line, account, from)
    const hint =
      problem || !account
        ? undefined
        : line.name && plain(line.name) !== plain(account.customerName)
          ? messageOf(words, 'line.otherName', { name: line.name })
          : earlier === undefined
            ? undefined
            : messageOf(words, 'line.twice', { line: earlier })
    return { ...line, account, waiting, problem, hint }
  })
}

export const totalOf = (lines: readonly PayrollLine[]): Decimal => add('0.00', ...lines.map(({ amount }) => amount ?? '0.00'))
export const payrollFee = (count: number): Decimal => fromMinor(toMinor(feeOf('PAYROLL_LINE', 'IDR')) * BigInt(count))

const NOT_ASKED: QueryState<Account> = { data: undefined, failure: undefined, fetching: false }

/** Watches many accounts as one store. It answers with the same map until one of them changed, which is what React compares. */
function accountSource(client: BankClient, cache: QueryCache, numbers: readonly string[]) {
  const keys = numbers.map((accountNo) => [accountNo, JSON.stringify(['accounts/{accountNo}', { accountNo }])] as const)
  let states: readonly QueryState<unknown>[] = []
  let answers: ReadonlyMap<string, QueryState<Account>> = new Map()
  return {
    subscribe(listener: () => void) {
      const stops = keys.map(([accountNo, key]) => cache.watch(key, (signal) => client.read('accounts/{accountNo}', { accountNo }, signal), listener))
      // The list that follows this one watches first. An account in both is never left, and so not read again with every line.
      return () => queueMicrotask(() => stops.forEach((stop) => stop()))
    },
    get() {
      const current = keys.map(([, key]) => cache.read(key))
      if (current.length !== states.length || current.some((state, index) => state !== states[index])) {
        states = current
        answers = new Map(keys.map(([accountNo], index) => [accountNo, current[index] as QueryState<Account>]))
      }
      return answers
    },
  }
}

/** The accounts behind many numbers at once, out of the same cache as a single account. */
export function useAccounts(numbers: readonly string[]): (accountNo: string) => QueryState<Account> {
  const { client, cache } = useBank()
  const wanted = [...new Set(numbers.filter((accountNo) => accountNo.length === 12))].join(' ')
  const source = useMemo(() => accountSource(client, cache, wanted ? wanted.split(' ') : []), [wanted, cache, client])
  const answers = useSyncExternalStore(source.subscribe, source.get)
  return (accountNo) => answers.get(accountNo) ?? NOT_ASKED
}
