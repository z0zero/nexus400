import { ledgerPath, yearStart, type LedgerScope } from '@/data/books'
import { useNames } from '@/i18n/useNames'
import { href } from '@/lib/router'
import styles from './Ledger.module.css'

/** Number and name share the frozen first cell, so a phone shows both beside every figure. It leads to the lines unless the reader may not open them. */
export function GlCell({ gl, scope }: { gl: string; scope?: LedgerScope }) {
  const name = useNames()
  const text = (
    <>
      <span className="mono">{gl}</span> <span>{name('gl', gl)}</span>
    </>
  )
  if (!scope) return <span className={styles.gl}>{text}</span>
  return (
    <a className={styles.gl} href={href(ledgerPath(gl, scope.to ? { from: yearStart(scope.to), ...scope } : scope))}>
      {text}
    </a>
  )
}
