import type { Journal } from '@/data/contract'
import { useLanguage, useT } from '@/i18n/core'
import { journal } from '@/i18n/journal.id'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import { formatDate, formatTime } from '@/lib/format'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { StatusWord } from '@/ui/StatusWord'
import styles from './Journal.module.css'

interface JournalTableProps {
  rows: readonly Journal[]
  /** Leaves out the date where every row belongs to one day. */
  timeOnly?: boolean
  onOpen?: (row: Journal) => void
  currentKey?: string
}

/** The append-only tape. A reversal is printed as its own line and names the line it corrects. */
export function JournalTable({ rows, timeOnly, onOpen, currentKey }: JournalTableProps) {
  const t = useT(journal)
  const name = useNames()
  const language = useLanguage()
  const remarkOf = useRemark()
  const columns: readonly Column<Journal>[] = [
    { id: 'posted', header: t(timeOnly ? 'col.time' : 'col.posted'), slot: 'meta', cell: (row) => <span className="nowrap">{timeOnly ? formatTime(row.postedAt) : `${formatDate(row.businessDate, language)}, ${formatTime(row.postedAt)}`}</span> },
    { id: 'reference', header: t('col.reference'), slot: 'metaEnd', cell: (row) => <Identifier value={row.reference} to={`/journal/${row.reference}`} /> },
    {
      id: 'type',
      header: t('col.type'),
      slot: 'primary',
      cell: (row) => (
        <span className={styles.entry}>
          {name('txn', row.txnCode)}
          {remarkOf(row) && <span className="help">{remarkOf(row)}</span>}
          {row.reversalOf && <span className="help">{t('reverses', { reference: row.reversalOf })}</span>}
          {row.reversedBy && <span className="help">{t('reversedBy', { reference: row.reversedBy })}</span>}
        </span>
      ),
    },
    { id: 'channel', header: t('col.channel'), cell: (row) => <span className="nowrap">{name('channel', row.channel)}</span> },
    {
      id: 'amount',
      header: t('col.amount'),
      align: 'end',
      slot: 'amount',
      cell: (row) => (
        <>
          <Money value={row.amount} currency={row.currency} /> <span className="help">{row.currency}</span>
        </>
      ),
    },
    // On a phone every row would end with the same word, so only a journal that no longer counts says it.
    { id: 'status', header: t('col.status'), slot: 'status', brief: (row) => row.status !== 'POSTED' && <StatusWord code={row.status} />, cell: (row) => <StatusWord code={row.status} /> },
  ]
  return <LedgerTable caption={t('entries')} columns={columns} rows={rows} rowKey={(row) => row.reference} rowName={(row) => row.reference} onOpen={onOpen} currentKey={currentKey} />
}
