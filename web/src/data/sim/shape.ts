import { ClientFailure } from '../client'
import type { Page } from '../contract'
import { daysBetween } from '@/lib/dates'

type Row = Readonly<Record<string, unknown>>

/** Contract field to view column. The type demands every field, so a contract change breaks the build. */
export type Shape<T> = { readonly [K in keyof T]-?: string }

export const shapeOf = <T>(shape: Shape<T>): Shape<T> => shape

export function toRecord<T>(shape: Shape<T>, row: object): T {
  return Object.fromEntries(Object.entries<string>(shape).map(([field, column]) => [field, (row as Row)[column] ?? null])) as T
}

export interface PageParams {
  page?: number
  size?: number
}

export function pageOf<T>(items: readonly T[], { page = 0, size = 20 }: PageParams): Page<T> {
  return { items: items.slice(page * size, (page + 1) * size), page, size, total: items.length }
}

/** One page of rows in contract form. Rows outside the page are not converted. */
export function pageOfRecords<T>(shape: Shape<T>, rows: readonly object[], paging: PageParams): Page<T> {
  const { items, ...rest } = pageOf(rows, paging)
  return { ...rest, items: items.map((row) => toRecord(shape, row)) }
}

/** Both dates belong to the range. A side that is left out is open. */
export function inRange<T extends { readonly from?: string; readonly to?: string }>(range: T, maxDays = Infinity): T {
  const { from, to } = range
  if (from !== undefined && to !== undefined && (from > to || daysBetween(from, to) >= maxDays)) throw new ClientFailure('REFUSED', 'VALIDATION_FAILED')
  return range
}

export function found<T>(record: T | null | undefined, symbol: string): T {
  if (record === null || record === undefined) throw new ClientFailure('NOT_FOUND', symbol)
  return record
}
