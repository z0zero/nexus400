import { useId, useState, type MouseEvent, type ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { NARROW, useMedia } from '@/lib/useMedia'
import { useOverflow } from '@/lib/useOverflow'
import { cx } from './cx'
import { Dialog } from './Dialog'
import { RowText } from './rowText'
import styles from './LedgerTable.module.css'

/** Where a column goes in the receipt row on a small screen. Amount, currency, status and reference are never left out. 'action' stands below the row. */
type Slot = 'primary' | 'amount' | 'meta' | 'metaEnd' | 'status' | 'action'

export interface Column<Row> {
  id: string
  header: string
  cell: (row: Row) => ReactNode
  align?: 'start' | 'end'
  slot?: Slot
  /** What the receipt row shows in place of the cell, where a value says nothing without its heading. The opened row has the heading and shows the cell. */
  brief?: (row: Row) => ReactNode
  width?: string
}

interface LedgerTableProps<Row> {
  /** Names the table for assistive technology. The visible title is the section stub. */
  caption: string
  columns: readonly Column<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string
  /** Plain-text name of a row, for example its reference. */
  rowName: (row: Row) => string
  onOpen?: (row: Row) => void
  /** Rows that lead nowhere for the person on the screen. A phone shows their columns instead. */
  canOpen?: (row: Row) => boolean
  currentKey?: string
  footer?: ReactNode
  /** Keeps a wide ledger as a table on small screens. Its first column stays in place when the others scroll. */
  tabular?: boolean
}

const cameFromControl = (event: MouseEvent) => (event.target as HTMLElement).closest('a, button, input, select, label') !== null || window.getSelection()?.type === 'Range'

export function LedgerTable<Row>(props: LedgerTableProps<Row>) {
  const narrow = useMedia(NARROW)
  return narrow && !props.tabular ? <ReceiptRows {...props} /> : <Table {...props} />
}

/** A table wider than its place scrolls inside its frame. Then the frame takes the focus, so the arrow keys reach every column. */
function Table<Row>({ caption, columns, rows, rowKey, onOpen, canOpen, currentKey, footer, tabular }: LedgerTableProps<Row>) {
  const t = useT(common)
  const hint = useId()
  const [frame, scrolls] = useOverflow<HTMLDivElement>()
  return (
    <>
      <div ref={frame} className={styles.frame} {...(scrolls ? { role: 'group', tabIndex: 0, 'aria-label': caption, 'aria-describedby': hint } : {})}>
        <table className={cx(styles.table, tabular && styles.wide, tabular && scrolls && styles.frozen)}>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {columns.map(({ id, header, align, width }) => (
                <th key={id} scope="col" className={cx(align === 'end' && styles.end)} style={width ? { width } : undefined}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const key = rowKey(row)
              const open = canOpen?.(row) === false ? undefined : onOpen
              return (
                <tr key={key} className={cx(open && styles.openable, key === currentKey && styles.current)} onClick={open && ((event) => !cameFromControl(event) && open(row))}>
                  {columns.map(({ id, cell, align }) => (
                    <td key={id} className={cx(align === 'end' && styles.end)}>
                      {cell(row)}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
          {footer && <tfoot>{footer}</tfoot>}
        </table>
      </div>
      {scrolls && (
        <p id={hint} className={styles.hint} data-print="hide">
          {t('table.scroll')}
        </p>
      )}
    </>
  )
}

/** Below 720 pixels each row is one large button. It opens every column, so nothing is lost. */
function ReceiptRows<Row>({ caption, columns, rows, rowKey, rowName, onOpen, canOpen }: LedgerTableProps<Row>) {
  const t = useT(common)
  const [open, setOpen] = useState<Row>()
  const inSlot = (slot: Slot, row: Row) => columns.filter((column) => column.slot === slot).map(({ id, cell, brief = cell }) => <span key={id}>{brief(row)}</span>)
  const actionOf = (row: Row) => columns.find(({ slot }) => slot === 'action')?.cell(row)
  const leads = (row: Row) => onOpen !== undefined && canOpen?.(row) !== false
  return (
    <>
      <ul className={styles.receipts} aria-label={caption}>
        {rows.map((row) => (
          <li key={rowKey(row)} className={cx(Boolean(actionOf(row)) && styles.withAction)}>
            <button type="button" className={styles.receipt} onClick={() => (leads(row) ? onOpen?.(row) : setOpen(row))} aria-haspopup={leads(row) ? undefined : 'dialog'}>
              <RowText value={true}>
                <span className={styles.primary}>{inSlot('primary', row)}</span>
                <span className={styles.amount}>{inSlot('amount', row)}</span>
                <span className={styles.meta}>{inSlot('meta', row)}</span>
                <span className={cx(styles.meta, styles.metaEnd)}>{inSlot('metaEnd', row)}</span>
                <span className={styles.statuses}>{inSlot('status', row)}</span>
              </RowText>
            </button>
            {Boolean(actionOf(row)) && <div className={styles.rowAction}>{actionOf(row)}</div>}
          </li>
        ))}
      </ul>
      {open !== undefined && (
        <Dialog title={rowName(open)} onClose={() => setOpen(undefined)}>
          <dl className={styles.facts} aria-label={t('details', { name: rowName(open) })}>
            {columns.filter(({ slot }) => slot !== 'action').map(({ id, header, cell }) => (
              <div key={id} style={{ display: 'contents' }}>
                <dt>{header}</dt>
                <dd>{cell(open)}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </>
  )
}
