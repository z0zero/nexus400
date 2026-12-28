import type { ReactNode } from 'react'
import { NARROW, useMedia } from '@/lib/useMedia'
import type { Column } from './LedgerTable'

/** On a small screen the columns that answer the question stand right behind the frozen first one, so nobody has to scroll to a total. */
export function useKeyColumns<Row>(columns: readonly Column<Row>[], keys: readonly string[]): readonly Column<Row>[] {
  const narrow = useMedia(NARROW)
  if (!narrow) return columns
  const isKey = ({ id }: Column<Row>) => keys.includes(id)
  const [first, ...rest] = columns
  return first ? [first, ...rest.filter(isKey), ...rest.filter((column) => !isKey(column))] : columns
}

/** The totals of a table, each under its own column in whatever order the columns stand. */
export function TotalRow<Row>({ label, columns, totals }: { label: string; columns: readonly Column<Row>[]; totals: Readonly<Record<string, ReactNode>> }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      {columns.slice(1).map(({ id }) => (
        <td key={id}>{totals[id]}</td>
      ))}
    </tr>
  )
}
