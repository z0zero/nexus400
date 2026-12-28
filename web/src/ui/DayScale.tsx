import type { ReactNode } from 'react'
import styles from './DayScale.module.css'

export interface DayStop {
  /** Day on which something changes. */
  day: number
  title: string
  detail: ReactNode
}

interface DayScaleProps {
  label: string
  /** Days that have passed. Past the last stop the line is full. */
  day: number
  /** At least the first and the last day, in ascending order. */
  stops: readonly DayStop[]
}

/** Passed days on a line that ends where the status changes. The dates are printed, so the line is never needed to read them. */
export function DayScale({ label, day, stops }: DayScaleProps) {
  const first = stops[0]!.day
  const last = stops.at(-1)!.day
  const width = Math.max(last - first, 1)
  const share = (at: number) => `${(Math.min(Math.max(at - first, 0), width) / width) * 100}%`
  const columns = stops.slice(1).map((stop, index) => `minmax(max-content, ${stop.day - stops[index]!.day}fr)`)
  return (
    <div className={styles.scale}>
      <div className={styles.line} aria-hidden="true">
        <span className={styles.passed} style={{ width: share(day) }} />
        {stops.map((stop) => (
          <span key={stop.day} className={styles.tick} style={{ left: share(stop.day) }} />
        ))}
        <span className={styles.now} style={{ left: share(day) }} />
      </div>
      <ol className={styles.stops} aria-label={label} style={{ gridTemplateColumns: columns.length > 1 ? columns.join(' ') : '1fr 1fr' }}>
        {stops.map((stop, index) => (
          <li key={stop.day} className={index === stops.length - 1 ? styles.last : undefined} style={{ gridColumn: Math.min(index + 1, Math.max(columns.length, 2)) }}>
            <span className={styles.title}>{stop.title}</span>
            <span className={styles.detail}>{stop.detail}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
