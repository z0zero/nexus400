import type { ReactNode } from 'react'
import styles from './Admin.module.css'

/** A value with its heading, for the rows of a phone, where the headings of the table are gone. */
export function Named({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className={styles.label}>{label}</span> {children}
    </>
  )
}
