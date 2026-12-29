import { balanceIn, BRANCHES, byCurrency, CURRENCIES, glAccount, readBranchBooks } from '@/data/books'
import type { BankClient } from '@/data/client'
import { railOf } from '@/data/catalog'
import { readAll } from '@/data/collect'
import type { DataOf, Schemas } from '@/data/contract'
import { fromMinor, toMinor, type Decimal } from '@/lib/money'

export type Run = DataOf<'recon/runs'>['items'][number]
export type Check = Run['checks'][number]
export type CheckCode = Check['check']
export type ExceptionRow = DataOf<'recon/exceptions'>['items'][number]
export type ExceptionType = ExceptionRow['type']

export const failed = (run: Run): number => run.checks.filter(({ result }) => result === 'FAIL').length
export const countOf = (run: Run): number => (run.result === 'PASS' ? run.checks.length : failed(run))

const CHECK_CODES: readonly string[] = ['TRIAL_BALANCE', 'INTERBRANCH', 'SUBLEDGER', 'TILL', 'INTEREST_PAYABLE', 'LOAN_INTEREST', 'CLEARING', 'SUSPENSE'] satisfies CheckCode[]
export const isCheck = (type: string): type is CheckCode => CHECK_CODES.includes(type)

/** One group of a check with the two amounts that must agree. */
export interface SideRow {
  branch?: string
  /** The control account, where a branch has several. */
  gl?: string
  currency: string
  left?: Decimal
  right?: Decimal
  /** Left less right, once both are known. */
  difference?: Decimal
}

/** Which side of a check needs which permission. An empty text means that no read of the contract gives that side. */
export const NEEDS: Record<CheckCode, { left: string; right: string }> = {
  TRIAL_BALANCE: { left: 'gl:read', right: 'gl:read' },
  INTERBRANCH: { left: 'gl:read', right: 'gl:read' },
  SUBLEDGER: { left: 'account:read', right: 'gl:read' },
  TILL: { left: 'till:read', right: 'gl:read' },
  INTEREST_PAYABLE: { left: 'account:read', right: 'gl:read' },
  LOAN_INTEREST: { left: '', right: 'gl:read' },
  CLEARING: { left: 'journal:read', right: 'gl:read' },
  SUSPENSE: { left: 'recon:read', right: 'gl:read' },
}

type Amounts = Map<string, bigint>
const keyOf = (branch: string, code: string, currency: string) => `${branch}/${code}/${currency}`
const put = (amounts: Amounts, key: string, amount: bigint) => amounts.set(key, (amounts.get(key) ?? 0n) + amount)

/** Every group either side knows. Groups without an amount on both sides say nothing and are left out. */
function pair(left: Amounts | undefined, right: Amounts | undefined): SideRow[] {
  const keys = [...new Set([...(left?.keys() ?? []), ...(right?.keys() ?? [])])]
  return keys
    .map((key) => {
      const [branch = '', code = '', currency = ''] = key.split('/')
      const [one, other] = [left && (left.get(key) ?? 0n), right && (right.get(key) ?? 0n)]
      return { branch, code, currency, one, other }
    })
    .filter(({ one, other }) => (one ?? 0n) !== 0n || (other ?? 0n) !== 0n)
    .sort((a, b) => a.branch.localeCompare(b.branch) || a.code.localeCompare(b.code) || byCurrency(a.currency, b.currency))
    .map(({ branch, code, currency, one, other }) => ({
      ...(branch && { branch }),
      ...(code && { gl: code }),
      currency,
      ...(one !== undefined && { left: fromMinor(one) }),
      ...(other !== undefined && { right: fromMinor(other) }),
      ...(one !== undefined && other !== undefined && { difference: fromMinor(one - other) }),
    }))
}

export interface Sides {
  rows: SideRow[]
  /** The left side has more records than a page can add up. */
  tooMany: boolean
}

export interface SidesParams {
  check: CheckCode
  left: boolean
  right: boolean
}

/** A side is left out when adding it up here would take too many reads. */
type Side = (client: BankClient, signal?: AbortSignal) => Promise<Amounts | undefined>

/** GL balances per branch, turned so that their natural side is positive. */
const gl =
  (codes: readonly string[]): Side =>
  async (client, signal) => {
    const books = await readBranchBooks(client, {}, signal)
    const amounts: Amounts = new Map()
    for (const branch of BRANCHES)
      for (const currency of CURRENCIES)
        for (const code of codes) {
          const balance = balanceIn(books, branch, code, currency)
          put(amounts, keyOf(branch, codes.length > 1 ? code : '', currency), glAccount(code)?.normal === 'D' ? balance : -balance)
        }
    return amounts
  }

const closing =
  (side: 'closingDebit' | 'closingCredit'): Side =>
  async (client, signal) => {
    const books = await readBranchBooks(client, {}, signal)
    return new Map(books.flatMap(({ branch, totals }) => totals.map((total) => [keyOf(branch ?? '', '', total.currency), toMinor(total[side])] as const)))
  }

/** GL 1900 nets to zero over all branches, so what some branches are owed is what the others owe. */
const between =
  (sign: 1n | -1n): Side =>
  async (client, signal) => {
    const books = await readBranchBooks(client, {}, signal)
    const amounts: Amounts = new Map()
    for (const branch of BRANCHES)
      for (const currency of CURRENCIES) {
        const balance = sign * balanceIn(books, branch, '1900', currency)
        if (balance > 0n) put(amounts, keyOf('', '', currency), balance)
      }
    return amounts
  }

/** Accounts are read one by one, which suits this bank but not one with a million of them. */
export const MOST_ACCOUNTS = 5000

const accounts =
  (field: 'ledgerBalance' | 'accruedPosted'): Side =>
  async (client, signal) => {
    const { total } = await client.read('accounts', { page: 0, size: 1 }, signal)
    if (total > MOST_ACCOUNTS) return undefined
    const amounts: Amounts = new Map()
    for (const account of await readAll(client, 'accounts', {}, signal)) put(amounts, keyOf(account.branch, field === 'ledgerBalance' ? account.controlGl : '', account.currency), toMinor(account[field]))
    return amounts
  }

const tills: Side = async (client, signal) => {
  const amounts: Amounts = new Map()
  for (const till of await readAll(client, 'tills', {}, signal)) if (till.status === 'OPEN') put(amounts, keyOf(till.branch, '', till.currency), toMinor(till.expectedAmount))
  return amounts
}

/** Clearing and suspense are held at the head office. */
const HEAD_OFFICE = '000'
const orders: Side = async (client, signal) => {
  const open = await Promise.all((['SENT', 'IN_DOUBT'] as const).map((status) => readAll(client, 'payments/orders', { status }, signal)))
  return new Map([[keyOf(HEAD_OFFICE, '', 'IDR'), open.flat().reduce((sum, { amount }) => sum + toMinor(amount), 0n)]])
}
const suspense: Side = async (client, signal) => {
  const amounts: Amounts = new Map()
  for (const { currency, amount } of await readAll(client, 'suspense', { status: 'OPEN' }, signal)) put(amounts, keyOf(HEAD_OFFICE, '', currency), toMinor(amount))
  return amounts
}

const SIDES: Record<CheckCode, { left?: Side; right: Side }> = {
  TRIAL_BALANCE: { left: closing('closingDebit'), right: closing('closingCredit') },
  INTERBRANCH: { left: between(1n), right: between(-1n) },
  SUBLEDGER: { left: accounts('ledgerBalance'), right: gl(['1200', '2010', '2020', '2030']) },
  TILL: { left: tills, right: gl(['1020']) },
  INTEREST_PAYABLE: { left: accounts('accruedPosted'), right: gl(['2100']) },
  LOAN_INTEREST: { right: gl(['1210']) },
  CLEARING: { left: orders, right: gl(['2310']) },
  SUSPENSE: { left: suspense, right: gl(['2300']) },
}

/** Both sides of a check as the books stand now, as far as the reader may see them. */
export async function readSides(client: BankClient, { check, left, right }: SidesParams, signal?: AbortSignal): Promise<Sides> {
  const sides = SIDES[check]
  const [one, other] = await Promise.all([left && sides.left ? sides.left(client, signal) : undefined, right ? sides.right(client, signal) : undefined])
  return { rows: pair(one, other), tooMany: left && sides.left !== undefined && one === undefined }
}

export type Detail =
  | { kind: 'differs'; branch?: string; gl?: string; currency: string; amount: Decimal }
  | { kind: 'differsInTotal'; amount: Decimal }
  | { kind: 'shortage' | 'overage'; userId: string }
  | { kind: 'silent'; rail: string; order: string }

/**
 * The bank writes the detail of an exception in English. The known sentences are read back, so that they can be said in both languages.
 * The server and the simulation word them differently, and the server names an order only as the source of the exception.
 */
export function readDetail(text: string, sourceRef: string | null = null): Detail | undefined {
  const differs = /^(?:(\d{3})\/)?(?:(\d{4})\/)?([A-Z]{3}) differs by (\d+\.\d{2})$/.exec(text)
  if (differs) return { kind: 'differs', ...(differs[1] && { branch: differs[1] }), ...(differs[2] && { gl: differs[2] }), currency: differs[3]!, amount: differs[4]! }
  const total = /^Reconciliation differs by (\d+\.\d{2})$/.exec(text)
  if (total) return { kind: 'differsInTotal', amount: total[1]! }
  const short = (/^Shortage at till close by (\S+)$/.exec(text) ?? /^Till of (\S+) is short$/.exec(text))?.[1]
  if (short) return { kind: 'shortage', userId: short }
  const over = (/^Overage at till close by (\S+)$/.exec(text) ?? /^Till of (\S+) is over$/.exec(text))?.[1]
  if (over) return { kind: 'overage', userId: over }
  const silent = /^(.+) did not confirm (\S+)$/.exec(text)
  if (silent) return { kind: 'silent', rail: silent[1]!, order: silent[2]! }
  const unanswered = /^No answer from (\S+)\.$/.exec(text)
  return unanswered && sourceRef ? { kind: 'silent', rail: railOf(unanswered[1]!)?.name ?? unanswered[1]!, order: sourceRef } : undefined
}

/** The contract has no read for one run or one exception, so a link to an old one looks through all of them. */
export const findRun = async (client: BankClient, { id }: { id: string }, signal?: AbortSignal): Promise<Run | null> => (await readAll(client, 'recon/runs', {}, signal)).find(({ reconId }) => reconId === id) ?? null
export const findException = async (client: BankClient, { id }: { id: string }, signal?: AbortSignal): Promise<ExceptionRow | null> => (await readAll(client, 'recon/exceptions', {}, signal)).find(({ exceptionId }) => exceptionId === id) ?? null

export type ExceptionStatus = Schemas['ExceptionStatus']
