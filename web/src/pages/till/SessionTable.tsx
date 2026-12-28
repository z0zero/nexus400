import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { till as words } from '@/i18n/till.id'
import { formatTime } from '@/lib/format'
import { isZero } from '@/lib/money'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Section } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import type { Till } from './rules'

interface SessionTableProps {
  title: string
  note?: string
  sessions: readonly Till[]
  /** The branch view names the tellers. The own sessions of one person do not need it. */
  named?: boolean
  action?: (till: Till) => ReactNode
}

/** Till sessions of the day with their count and what was missing or left over. */
export function SessionTable({ title, note, sessions, named, action }: SessionTableProps) {
  const say = useT(words)
  const hours = ({ openedAt, closedAt }: Till) => `${formatTime(openedAt)}${closedAt ? ` ${say('to')} ${formatTime(closedAt)}` : ''}`
  const columns: readonly (Column<Till> | false)[] = [
    named === true && { id: 'owner', header: say('till.owner'), slot: 'primary', cell: ({ userName, userId }) => <strong>{userName || userId}</strong> },
    { id: 'hours', header: say('hours'), slot: named ? 'meta' : 'primary', cell: hours },
    { id: 'opening', header: say('opening'), align: 'end', cell: ({ openingAmount }) => <Money value={openingAmount} currency="IDR" /> },
    { id: 'in', header: say('cashIn'), align: 'end', cell: ({ cashIn }) => <Money value={cashIn} currency="IDR" /> },
    { id: 'out', header: say('cashOut'), align: 'end', cell: ({ cashOut }) => <Money value={cashOut} currency="IDR" /> },
    { id: 'expected', header: say('expected.short'), align: 'end', slot: 'amount', cell: ({ expectedAmount }) => <Money value={expectedAmount} currency="IDR" /> },
    { id: 'counted', header: say('counted'), align: 'end', cell: ({ countedAmount }) => (countedAmount === null ? '' : <Money value={countedAmount} currency="IDR" />) },
    {
      id: 'difference',
      header: say('difference'),
      align: 'end',
      slot: 'metaEnd',
      cell: ({ differenceAmount }) => differenceAmount !== null && (isZero(differenceAmount) ? <Money value={differenceAmount} currency="IDR" /> : <strong><Money value={differenceAmount} currency="IDR" /></strong>),
    },
    { id: 'status', header: say('status'), slot: 'status', cell: ({ status }) => <StatusWord code={status} /> },
    action !== undefined && { id: 'action', header: say('action'), slot: 'action', cell: action },
  ]
  return (
    <Section title={title} note={note} flush>
      <LedgerTable caption={title} columns={columns.filter((column) => column !== false)} rows={sessions} rowKey={({ tillId }) => tillId} rowName={({ userName, tillId }) => `${userName}, ${tillId}`} />
    </Section>
  )
}
