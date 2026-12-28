import { cx } from './cx'
import { StatusWord, type StatusCode } from './StatusWord'
import styles from './DayLine.module.css'

export interface DayStop {
  id: string
  name: string
  status: StatusCode
  /** Replaces the usual word of the status, for example 'Next'. */
  word?: string
  /** Date, reason or error, already formatted. */
  detail?: string
  /** The step a restart would resume at. */
  restart?: boolean
}

/** What a business day still has to pass, in order. Used on batch screens only. A narrow sheet stacks the stops. */
export function DayLine({ label, stops }: { label: string; stops: readonly DayStop[] }) {
  return (
    <ol className={styles.line} aria-label={label}>
      {stops.map(({ id, name, status, word, detail, restart }) => (
        <li key={id} className={styles.stop}>
          <p className={styles.name}>{name}</p>
          <p className={styles.mark}>
            <StatusWord code={status} word={word} />
          </p>
          {detail && <p className={cx('help', restart && styles.restart)}>{detail}</p>}
        </li>
      ))}
    </ol>
  )
}
