import { useEffect, useId, type ReactNode } from 'react'
import { focusHeading } from '@/lib/arrival'
import { cx } from './cx'
import { PrintOrigin } from './PrintOrigin'
import { InsideSection } from './StateHeading'
import { wholeNumbers } from './wholeNumbers'
import styles from './Sheet.module.css'

interface PageProps {
  title: string
  /** Screen code shared by the web page and the 5250 display file. */
  code?: string
  sub?: ReactNode
  tools?: ReactNode
  children: ReactNode
}

/** The heading takes focus after navigation, so a screen reader starts at the new page. */
export function Page({ title, code, sub, tools, children }: PageProps) {
  useEffect(focusHeading, [])
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 tabIndex={-1} data-page-title>
            {wholeNumbers(title)}
          </h1>
          {(code || sub) && (
            <p className={styles.sub}>
              {code && <span className={styles.code}>{code}</span>}
              {sub && <span>{typeof sub === 'string' ? wholeNumbers(sub) : sub}</span>}
            </p>
          )}
        </div>
        {tools && <div data-print="hide">{tools}</div>}
      </header>
      {children}
      <PrintOrigin />
    </div>
  )
}

/** One ruled sheet. Rules divide it; there are no cards. */
export function Sheet({ children, busy }: { children: ReactNode; busy?: boolean }) {
  return (
    <div className={styles.sheet} aria-busy={busy || undefined}>
      {children}
    </div>
  )
}

interface SectionProps {
  title: string
  note?: ReactNode
  actions?: ReactNode
  /** Removes the padding so that a table meets the rules. */
  flush?: boolean
  children: ReactNode
}

/** The stub on the left names the section and counts it, the body on the right does the work. */
export function Section({ title, note, actions, flush, children }: SectionProps) {
  const id = useId()
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.stub}>
        <h2 id={id}>{title}</h2>
        {note && <p className={styles.note}>{typeof note === 'string' ? wholeNumbers(note) : note}</p>}
        {actions && <div className={styles.stubActions} data-print="hide">{actions}</div>}
      </div>
      <div className={cx(styles.body, flush && styles.flush)}>
        <InsideSection value>{children}</InsideSection>
      </div>
    </section>
  )
}
