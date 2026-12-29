import type { BankClient } from '@/data/client'
import type { DataOf, Journal, Schemas } from '@/data/contract'
import { byCurrency } from '@/data/books'
import { readAll } from '@/data/collect'
import { daysBetween } from '@/lib/dates'
import { add, fromMinor, toMinor, type Decimal } from '@/lib/money'

export type Volume = Pick<Schemas['Volume'], 'journalCount' | 'values'>
export interface DayTotals {
  count: number
  values: Volume['values']
  byType: (Volume & { txnCode: string })[]
  byChannel: (Volume & { channel: string })[]
}

function volume(journals: readonly Journal[]): Volume {
  const sums = new Map<Schemas['CurrencyCode'], bigint>()
  for (const { currency, amount } of journals) sums.set(currency, (sums.get(currency) ?? 0n) + toMinor(amount))
  return { journalCount: journals.length, values: [...sums].sort(([left], [right]) => byCurrency(left, right)).map(([currency, minor]) => ({ currency, amount: fromMinor(minor) })) }
}

const grouped = <Key extends string>(journals: readonly Journal[], keyOf: (journal: Journal) => Key) =>
  [...new Set(journals.map(keyOf))].sort().map((key) => ({ key, ...volume(journals.filter((journal) => keyOf(journal) === key)) }))

/** The totals the overview has for today, for any other date. */
export function totalsOf(journals: readonly Journal[]): DayTotals {
  const { journalCount, values } = volume(journals)
  return {
    count: journalCount,
    values,
    byType: grouped(journals, ({ txnCode }) => txnCode).map(({ key, ...rest }) => ({ txnCode: key, ...rest })),
    byChannel: grouped(journals, ({ channel }) => channel).map(({ key, ...rest }) => ({ channel: key, ...rest })),
  }
}

/** An earlier date has no totals in the contract, so its journals are read one by one. A day of a large bank is too long for that. */
export const MOST_JOURNALS = 5000

export type DayAnswer = DayTotals | { tooMany: number }

export interface DayScope {
  businessDate?: string
  branch?: string
}

export async function readDay(client: BankClient, { businessDate, branch }: DayScope, signal?: AbortSignal): Promise<DayAnswer> {
  if (!businessDate) {
    const { today } = await client.read('overview', { branch }, signal)
    return { count: today.journalCount, values: today.values, byType: today.byTxnCode, byChannel: today.byChannel }
  }
  const { total } = await client.read('journals', { businessDate, branch, page: 0, size: 1 }, signal)
  return total > MOST_JOURNALS ? { tooMany: total } : totalsOf(await readAll(client, 'journals', { businessDate, branch }, signal))
}

export type Till = DataOf<'tills'>['items'][number]
export const readTills = (client: BankClient, scope: { businessDate: string }, signal?: AbortSignal): Promise<Till[]> => readAll(client, 'tills', scope, signal)

export type SuspenseItem = DataOf<'suspense'>['items'][number]
export type ExceptionItem = DataOf<'recon/exceptions'>['items'][number]

export const AGES = ['TODAY', 'FROM_1_TO_7', 'FROM_8_TO_30', 'OVER_30'] as const
export type Age = (typeof AGES)[number]

/** Calendar days since a business date. A later date counts as today. */
export const ageOf = (opened: string, businessDate: string): number => Math.max(daysBetween(opened, businessDate), 0)
export const bucketOf = (days: number): Age => (days === 0 ? 'TODAY' : days <= 7 ? 'FROM_1_TO_7' : days <= 30 ? 'FROM_8_TO_30' : 'OVER_30')

export interface AgeRow {
  bucket: Age
  suspense: number
  amount: Decimal
  exceptions: number
}

/** Suspense amounts are rupiah, because every rail is. Exceptions are counted, not added: a type can have no amount. */
export function ageRows(suspense: readonly SuspenseItem[], exceptions: readonly ExceptionItem[], businessDate: string): AgeRow[] {
  return AGES.map((bucket) => {
    const items = suspense.filter((item) => bucketOf(ageOf(item.businessDate, businessDate)) === bucket)
    return {
      bucket,
      suspense: items.length,
      amount: add('0.00', ...items.map(({ amount }) => amount)),
      exceptions: exceptions.filter((item) => bucketOf(ageOf(item.businessDate, businessDate)) === bucket).length,
    }
  })
}

export const readOpenItems = async (client: BankClient, _: object, signal?: AbortSignal): Promise<{ suspense: SuspenseItem[]; exceptions: ExceptionItem[] }> => {
  const [suspense, exceptions] = await Promise.all([readAll(client, 'suspense', { status: 'OPEN' }, signal), readAll(client, 'recon/exceptions', { status: 'OPEN' }, signal)])
  const oldest = (left: { businessDate: string }, right: { businessDate: string }) => left.businessDate.localeCompare(right.businessDate)
  return { suspense: suspense.toSorted(oldest), exceptions: exceptions.toSorted(oldest) }
}
