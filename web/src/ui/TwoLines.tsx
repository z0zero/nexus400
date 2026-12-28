import type { ReactNode } from 'react'
import styles from './TwoLines.module.css'

/** Two facts in one table cell, for tables that are too narrow to give each its own column. */
export function TwoLines({ children, second }: { children: ReactNode; second: ReactNode }) {
  return (
    <>
      <span className={styles.line}>{children}</span>
      {second && <span className={styles.second}>{second}</span>}
    </>
  )
}
