import { useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { add, formatMoney } from '@/lib/money'
import { Button } from '@/ui/Button'
import type { Bucket, Rung } from './rules'
import styles from './Deposits.module.css'

/** Principal by days to maturity. A rung is a filter for the list below, because its customers are the ones to call. */
export function Ladder({ rungs, total, chosen, onChoose }: { rungs: readonly Rung[]; total: string; chosen: Bucket | undefined; onChoose: (bucket: Bucket | undefined) => void }) {
  const t = useT(deposits)
  return (
    <table className={styles.ladder}>
      <caption className="visually-hidden">{t('ladder')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('ladder.due')}</th>
          <th scope="col" className={styles.end}>
            {t('ladder.count')}
          </th>
          <th scope="col" className={styles.end}>
            {t('ladder.principal')}
          </th>
          <td className={styles.bar} />
        </tr>
      </thead>
      <tbody>
        {rungs.map(({ bucket, count, principal, share }) => (
          <tr key={bucket} className={bucket === chosen ? styles.chosen : undefined}>
            <th scope="row">
              <Button look="quiet" aria-pressed={bucket === chosen} onClick={() => onChoose(bucket === chosen ? undefined : bucket)}>
                {t(`bucket.${bucket}`)}
              </Button>
              <span className={styles.thin} style={{ width: `${share}%` }} aria-hidden="true" />
            </th>
            <td className={styles.end}>{count}</td>
            <td className={styles.end}>{formatMoney(principal, 'IDR')}</td>
            <td className={styles.bar} aria-hidden="true">
              <span style={{ width: `${share}%` }} />
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{total}</th>
          <td className={styles.end}>{rungs.reduce((sum, { count }) => sum + count, 0)}</td>
          <td className={styles.end}>{formatMoney(rungs.reduce((sum, { principal }) => add(sum, principal), '0.00'), 'IDR')}</td>
          <td className={styles.bar} />
        </tr>
      </tfoot>
    </table>
  )
}
