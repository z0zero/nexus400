import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { errorEntry } from '@/i18n/errors'
import { lab } from '@/i18n/lab.id'
import { StatusWord } from '@/ui/StatusWord'
import type { ExperimentId, Step } from './experiments'
import styles from './Lab.module.css'

/** What was sent, by whom, and what the engine answered, in the order it happened. */
export function Steps({ id, steps, values }: { id: ExperimentId; steps: readonly Step[]; values: Readonly<Record<string, string>> }) {
  const t = useT(lab)
  const language = useLanguage()
  const { users } = useSession()
  return (
    <ol className={styles.steps} aria-label={t('steps')}>
      {steps.map(({ by, answer, symbol, reference, replayed, values: own }, index) => {
        const error = symbol ? errorEntry(symbol) : undefined
        const check = answer === 'PASS' || answer === 'FAIL'
        return (
          <li key={index} className={styles.step}>
            <span className={styles.number} aria-hidden="true">
              {index + 1}
            </span>
            <div>
              <p>{t(`${id}.step.${index + 1}` as 'interruption.step.1', { ...values, ...own })}</p>
              <p className={styles.by}>{by ? (users.find(({ userId }) => userId === by)?.name ?? by) : t('step.copy')}</p>
            </div>
            <div>
              <StatusWord code={answer === 'DEADLOCK' ? 'FAILED' : answer} word={answer === 'DEADLOCK' ? t('step.deadlock') : check ? t(answer === 'PASS' ? 'seal.intact' : 'seal.broken') : undefined} />
              {error && (
                <p className={styles.detail}>
                  <span className={styles.code}>{error.code}</span> {error[language]}
                </p>
              )}
              {answer === 'UNKNOWN' && <p className={styles.detail}>{t('step.unknown')}</p>}
              {reference && <p className={styles.detail}>{replayed ? t('step.replayed', { reference }) : reference}</p>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
