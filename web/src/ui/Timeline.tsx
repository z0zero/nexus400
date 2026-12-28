import type { ReactNode } from 'react'
import { cx } from './cx'
import styles from './Timeline.module.css'

export interface TimelineEvent {
  id: string
  time: string
  title: string
  detail?: ReactNode
  /** done marks the moment money moved, undone the moment it was moved back */
  mark?: 'done' | 'undone'
}

export function Timeline({ label, events }: { label: string; events: readonly TimelineEvent[] }) {
  return (
    <ol className={styles.timeline} aria-label={label}>
      {events.map(({ id, time, title, detail, mark }) => (
        <li key={id} className={cx(styles.event, mark && styles[mark])}>
          <span className={styles.time}>{time}</span>
          <div>
            <p className={styles.title}>{title}</p>
            {detail && <p className={styles.detail}>{detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}
