import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { LedgerTable, type Column } from '../LedgerTable'
import styles from './chart.module.css'

/** Exact values behind a chart. Every chart has one, so no value depends on hovering. */
export function ChartTable<Row>({ caption, columns, rows, rowKey }: { caption: string; columns: readonly Column<Row>[]; rows: readonly Row[]; rowKey: (row: Row) => string }) {
  const t = useT(common)
  return (
    <details className={styles.data}>
      <summary>{t('table')}</summary>
      <LedgerTable caption={caption} columns={columns} rows={rows} rowKey={rowKey} rowName={rowKey} tabular />
    </details>
  )
}

export function ChartFigure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className={styles.figure} aria-label={label}>
      {children}
    </figure>
  )
}
