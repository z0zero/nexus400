import type { ReactNode } from 'react'
import { useLanguage, useT } from '@/i18n/core'
import { lab } from '@/i18n/lab.id'
import { formatDayOf } from '@/lib/format'
import { href } from '@/lib/router'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Section } from '@/ui/Sheet'
import { recordedRuns, type RecordedRun } from './recorded'
import type { Experiment } from './experiments'
import styles from './Lab.module.css'

export const DEADLOCK_TEST = 'server/src/test/java/io/nexus400/reference/DeadlockIT.java'

/** A figure of a recorded run never stands without its date, its commit and its machine. */
function Run({ run }: { run: RecordedRun }) {
  const t = useT(lab)
  const language = useLanguage()
  const { shows, values, passed, finishedAt, commit, database, processors, model, file } = run
  return (
    <li>
      <p>
        {passed ? t(`evidence.${shows}`, values) : t('evidence.failed')}
        {shows === 'scenario' && (
          <>
            {' '}
            <a href={href(`/parity/${values.scenario}?engine=reference`)}>{t('evidence.compare')}</a>
          </>
        )}
      </p>
      <p className={styles.by}>{t('evidence.run', { date: formatDayOf(finishedAt, language), commit: commit.slice(0, 7), database, processors, model })}</p>
      <p className={styles.file}>{file}</p>
    </li>
  )
}

const Row = ({ mode, children }: { mode: 'SIMULATION' | 'REFERENCE' | 'PENDING'; children: ReactNode }) => (
  <div className={styles.source}>
    <dt>
      <ProvenanceTag mode={mode} />
    </dt>
    <dd>{children}</dd>
  </div>
)

/** Three engines, three answers. What one of them showed is never offered as evidence for another. */
export function EvidenceSection({ experiment, seen }: { experiment: Experiment; seen: boolean }) {
  const t = useT(lab)
  const runs = recordedRuns(experiment)
  return (
    <Section title={t('evidence')} note={t('evidence.note')}>
      <dl className={styles.sources}>
        <Row mode="SIMULATION">
          <p>{t(`evidence.${experiment.basis}.${seen ? 'seen' : 'ready'}`)}</p>
        </Row>
        <Row mode="REFERENCE">
          {runs.length > 0 ? (
            <ul className={styles.runs}>
              {runs.map((run) => (
                <Run key={run.shows} run={run} />
              ))}
            </ul>
          ) : (
            <>
              <p>{t(experiment.id === 'deadlock' ? 'evidence.none.deadlock' : 'evidence.none')}</p>
              {experiment.id === 'deadlock' && <p className={styles.file}>{DEADLOCK_TEST}</p>}
            </>
          )}
        </Row>
        <Row mode="PENDING">
          <p>{t('evidence.native')}</p>
        </Row>
      </dl>
    </Section>
  )
}
