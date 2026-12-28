import type { ReactNode } from 'react'
import { useLanguage, useT } from '@/i18n/core'
import { lab } from '@/i18n/lab.id'
import { formatDate } from '@/lib/format'
import { NARROW, useMedia } from '@/lib/useMedia'
import { cx } from '@/ui/cx'
import { Money } from '@/ui/Money'
import type { Observation, Row } from './experiments'
import styles from './Lab.module.css'

const wide = ({ kind }: Row) => kind === 'digest' || kind === 'text'

function Value({ row, position }: { row: Row; position: number }) {
  const t = useT(lab)
  const language = useLanguage()
  const value = row.values[position]!
  const changed = position > 0 && value !== row.values[position - 1]
  const shown: ReactNode = row.kind === 'money' ? <Money value={value} currency="IDR" /> : row.kind === 'date' ? <span className="nowrap">{formatDate(value, language)}</span> : value
  const look = cx(row.kind === 'digest' && styles.digest)
  if (!changed) return <span className={look}>{shown}</span>
  return (
    <strong className={look}>
      {shown}
      <span className="visually-hidden"> {t('changed.mark')}</span>
    </strong>
  )
}

/** The same measures at every stage, side by side. A value that differs from the stage before stands out. */
export function Readings({ observation: { stages, rows }, caption }: { observation: Observation; caption: string }) {
  const t = useT(lab)
  const narrow = useMedia(NARROW)
  const nameOf = ({ measure, name = '' }: Row) => t(`measure.${measure}`, { name })
  if (narrow)
    return (
      <ul className={styles.measures} aria-label={caption}>
        {rows.map((row) => (
          <li key={nameOf(row)}>
            <p className={styles.measure}>{nameOf(row)}</p>
            <dl className={cx(styles.stages, wide(row) && styles.long)}>
              {stages.map((stage, position) => (
                <div key={stage}>
                  <dt>{t(`stage.${stage}`)}</dt>
                  <dd>
                    <Value row={row} position={position} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    )
  return (
    <table className={styles.readings}>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{t('col.measure')}</th>
          {stages.map((stage) => (
            <th key={stage} scope="col" className={cx(!wide(rows[0]!) && styles.end)}>
              {t(`stage.${stage}`)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={nameOf(row)}>
            <th scope="row">{nameOf(row)}</th>
            {stages.map((stage, position) => (
              <td key={stage} className={cx(!wide(row) && styles.end)}>
                <Value row={row} position={position} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
