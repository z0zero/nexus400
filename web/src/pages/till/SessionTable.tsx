import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { till as words } from '@/i18n/till.id'
import { formatTime } from '@/lib/format'
import { isZero } from '@/lib/money'
import { useMedia } from '@/lib/useMedia'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Section } from '@/ui/Sheet'
import type { Till } from './rules'
import styles from './Till.module.css'
import { TillStatus } from './TillStatus'

/** Ten columns with Indonesian headers need more than the usual limit for tables beside the menu. */
const TIGHT = '(min-width: 721px) and (max-width: 1359px)'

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
  // Between a phone and a full window the status and the action must not hide behind the edge.
  // Cash in and out are part of the expected cash, and next to a count so is the opening cash.
  const tight = useMedia(TIGHT) && named === true
  const anyClosed = sessions.some(({ status }) => status === 'CLOSED')
  const hours = ({ openedAt, closedAt }: Till) => `${formatTime(openedAt)}${closedAt ? ` ${say('to')} ${formatTime(closedAt)}` : ''}`
  const columns: readonly (Column<Till> | false)[] = [
    named === true && {
      id: 'owner',
      header: say('till.owner'),
      slot: 'primary',
      cell: (till) => (
        <>
          <strong>{till.userName || till.userId}</strong>
          {tight && <span className={styles.hours}>{hours(till)}</span>}
        </>
      ),
    },
    !tight && { id: 'hours', header: say('hours'), slot: named ? 'meta' : 'primary', cell: hours },
    !(tight && anyClosed) && { id: 'opening', header: say('opening'), align: 'end', cell: ({ openingAmount }) => <Money value={openingAmount} currency="IDR" /> },
    !tight && { id: 'in', header: say('cashIn'), align: 'end', cell: ({ cashIn }) => <Money value={cashIn} currency="IDR" /> },
    !tight && { id: 'out', header: say('cashOut'), align: 'end', cell: ({ cashOut }) => <Money value={cashOut} currency="IDR" /> },
    { id: 'expected', header: say('expected.short'), align: 'end', slot: 'amount', cell: ({ expectedAmount }) => <Money value={expectedAmount} currency="IDR" /> },
    anyClosed && { id: 'counted', header: say('counted'), align: 'end', cell: ({ countedAmount }) => (countedAmount === null ? '' : <Money value={countedAmount} currency="IDR" />) },
    anyClosed && {
      id: 'difference',
      header: say('difference'),
      align: 'end',
      slot: 'metaEnd',
      cell: ({ differenceAmount }) => differenceAmount !== null && (isZero(differenceAmount) ? <Money value={differenceAmount} currency="IDR" /> : <strong><Money value={differenceAmount} currency="IDR" /></strong>),
    },
    { id: 'status', header: say('status'), slot: 'status', cell: ({ status }) => <TillStatus status={status} /> },
    action !== undefined && { id: 'action', header: say('action'), slot: 'action', cell: (till) => action(till) && <span className="nowrap">{action(till)}</span> },
  ]
  return (
    <Section title={title} note={note} flush>
      <LedgerTable caption={title} columns={columns.filter((column) => column !== false)} rows={sessions} rowKey={({ tillId }) => tillId} rowName={({ userName, tillId }) => `${userName}, ${tillId}`} />
    </Section>
  )
}
