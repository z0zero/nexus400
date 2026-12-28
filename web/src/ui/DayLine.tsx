import { cx } from './cx'
import { StatusWord, type StatusCode } from './StatusWord'
import styles from './DayLine.module.css'

export interface DayStop {
  id: string
  name: string
  status: StatusCode
  /** Time, item count or error, already formatted. */
  detail?: string
  /** The step a restart would resume at. */
  restart?: boolean
}

/** Steps of a business day in order. Used on batch screens only. */
export function DayLine({ label, stops }: { label: string; stops: readonly DayStop[] }) {
  return (
    <ol className={styles.line} aria-label={label} tabIndex={0}>
      {stops.map(({ id, name, status, detail, restart }) => (
        <li key={id} className={styles.stop}>
          <span className={styles.mark}>
            <StatusWord code={status} word="" />
          </span>
          <div className={cx(restart && styles.restart)}>
            <p className={cx('mono', styles.name)}>{name}</p>
            <StatusWord code={status} />
            {detail && <p className="help">{detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  )
}
