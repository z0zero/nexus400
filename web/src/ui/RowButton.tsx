import type { ReactNode } from 'react'
import { useRowText } from './rowText'
import styles from './RowButton.module.css'

/** Opens a table row from the keyboard. On a small screen the whole row is a button already, so this is plain text there. */
export function RowButton({ onClick, label, children }: { onClick: () => void; label?: string; children: ReactNode }) {
  const textOnly = useRowText()
  if (textOnly) return <span className="mono nowrap">{children}</span>
  return (
    <button type="button" className={styles.button} onClick={onClick} aria-label={label}>
      {children}
    </button>
  )
}
