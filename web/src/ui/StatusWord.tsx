import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { cx } from './cx'
import styles from './StatusWord.module.css'

type Shape = 'circle' | 'half' | 'diamond' | 'square' | 'back' | 'octagon' | 'triangle'
type Tone = 'posted' | 'wait' | 'fail' | 'unknown' | 'neutral' | 'action'

const LOOK = {
  DRAFT: ['circle', 'neutral'],
  PENDING_APPROVAL: ['diamond', 'wait'],
  PENDING: ['diamond', 'wait'],
  POSTING: ['half', 'action'],
  POSTED: ['square', 'posted'],
  COMPLETED: ['square', 'posted'],
  APPROVED: ['square', 'posted'],
  RESOLVED: ['square', 'posted'],
  PASS: ['square', 'posted'],
  ACTIVE: ['square', 'posted'],
  REVERSED: ['back', 'neutral'],
  REJECTED: ['octagon', 'fail'],
  FAILED: ['octagon', 'fail'],
  FAIL: ['octagon', 'fail'],
  UNKNOWN: ['triangle', 'unknown'],
  OPEN: ['diamond', 'wait'],
  INACTIVE: ['circle', 'neutral'],
  DORMANT: ['circle', 'neutral'],
  CLOSED: ['back', 'neutral'],
  EXPIRED: ['back', 'neutral'],
  EVIDENCE_PENDING: ['diamond', 'wait'],
  SENT: ['half', 'action'],
  SETTLED: ['square', 'posted'],
  IN_DOUBT: ['triangle', 'unknown'],
} as const satisfies Record<string, readonly [Shape, Tone]>

export type StatusCode = keyof typeof LOOK

const isStatusCode = (code: string): code is StatusCode => code in LOOK

function Symbol({ shape }: { shape: Shape }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }
  return (
    <svg className={styles.symbol} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      {shape === 'circle' && <circle cx="6" cy="6" r="4.5" {...line} />}
      {shape === 'half' && (
        <>
          <circle cx="6" cy="6" r="4.5" {...line} />
          <path d="M6 1.5a4.5 4.5 0 0 1 0 9z" fill="currentColor" />
        </>
      )}
      {shape === 'diamond' && <path d="M6 .8 11.2 6 6 11.2.8 6z" fill="currentColor" />}
      {shape === 'square' && <path d="M1.5 1.5h9v9h-9z" fill="currentColor" />}
      {shape === 'back' && (
        <>
          <path d="M1.5 1.5h9v9h-9z" {...line} />
          <path d="M8.6 6H3.6M5.6 4 3.6 6l2 2" {...line} strokeWidth={1.3} />
        </>
      )}
      {shape === 'octagon' && (
        <>
          <path d="M3.7.7h4.6l3 3v4.6l-3 3H3.7l-3-3V3.7z" fill="currentColor" />
          <path d="m4 4 4 4M8 4 4 8" stroke="var(--sheet)" strokeWidth="1.5" />
        </>
      )}
      {shape === 'triangle' && (
        <>
          <path d="M6 1 11.4 10.8H.6z" {...line} strokeDasharray="2.2 1.4" />
          <path d="M6 4.4v3M6 8.5v1.1" stroke="currentColor" strokeWidth="1.3" />
        </>
      )}
    </svg>
  )
}

/** Symbol, word and colour together, so a status never depends on colour alone. */
export function StatusWord({ code, word }: { code: StatusCode | (string & {}); word?: string }) {
  const t = useT(common)
  const known = isStatusCode(code)
  const [shape, tone] = known ? LOOK[code] : (['circle', 'neutral'] as const)
  return (
    <span className={cx(styles.status, styles[tone])}>
      <Symbol shape={shape} />
      <span>{word ?? (known ? t(`status.${code}`) : code)}</span>
    </span>
  )
}
