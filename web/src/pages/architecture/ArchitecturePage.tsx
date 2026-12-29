import { useDecisions } from '@/data/rules'
import { architecture } from '@/i18n/architecture.id'
import { useLanguage, useT } from '@/i18n/core'
import { usePageMessage } from '@/lib/dock'
import { href, useQueryState } from '@/lib/router'
import { cx } from '@/ui/cx'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { Segments } from '@/ui/Tabs'
import styles from './Architecture.module.css'
import { Reasons } from './DecisionLink'
import { FLOWS, type Stage } from './flows'
import { BOUNDARIES, FAILURES } from './parts'
import { Parts } from './Parts'

const listOf = (value: string | undefined) => (value === undefined ? [] : [value])

function Boundaries() {
  const t = useT(architecture)
  return (
    <Section title={t('boundaries')} note={t('boundaries.note')} flush>
      <table className={styles.boundaries}>
        <caption className="visually-hidden">{t('boundaries')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('boundaries')}</th>
            <th scope="col">{t('crosses')}</th>
            <th scope="col">{t('never')}</th>
          </tr>
        </thead>
        <tbody>
          {BOUNDARIES.map(({ id, rule, decision }) => (
            <tr key={id}>
              <th scope="row">
                <strong>{t(`boundary.${id}`)}</strong>
                <Reasons rules={listOf(rule)} decisions={listOf(decision)} />
              </th>
              <td>
                <span className={styles.label}>
                  {t('crosses')}
                </span>
                {t(`boundary.${id}.crosses`)}
              </td>
              <td>
                <span className={styles.label}>
                  {t('never')}
                </span>
                {t(`boundary.${id}.never`)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}

/** Steps on the left, what remains after a stop on the right. A transaction carries a bar, and its commit is a heavy line. */
function StageView({ stage: { title, stops, steps, commit }, first }: { stage: Stage; first: number }) {
  const t = useT(architecture)
  return (
    <section className={cx(styles.stage, commit && styles.transaction)} aria-label={t(`stage.${title}`)}>
      <div className={styles.stageSteps}>
        <h3>{t(`stage.${title}`)}</h3>
        <ol start={first}>
          {steps.map(({ id, rule }) => (
            <li key={id}>
              {t(`step.${id}`)} {rule && <Reasons rules={[rule]} />}
            </li>
          ))}
        </ol>
      </div>
      <div className={styles.stops}>
        <h4>{t('stops')}</h4>
        <p>{t(`stops.${stops}`)}</p>
      </div>
      {commit && <p className={styles.commit}>{t(`commit.${commit}`)}</p>}
    </section>
  )
}

function Transfer() {
  const t = useT(architecture)
  const [query, setQuery] = useQueryState()
  const flow = query.flow === 'external' ? 'external' : 'internal'
  const stages = FLOWS[flow]
  return (
    <Section title={t('transfer')} note={t('transfer.note')}>
      <Segments
        label={t('flow')}
        value={flow}
        options={[
          { value: 'internal', label: t('flow.internal') },
          { value: 'external', label: t('flow.external') },
        ]}
        onChange={(next) => setQuery({ flow: next === 'external' ? next : undefined })}
      />
      <div className={styles.stages}>
        {stages.map((stage, index) => (
          <StageView key={stage.title} stage={stage} first={1 + stages.slice(0, index).reduce((count, { steps }) => count + steps.length, 0)} />
        ))}
      </div>
    </Section>
  )
}

function Failures() {
  const t = useT(architecture)
  return (
    <Section title={t('failures')} note={t('failures.note')} flush>
      <ul className={styles.failures}>
        {FAILURES.map(({ id, rule, decision, experiment }) => (
          <li key={id}>
            <h3>{t(`failure.${id}`)}</h3>
            <div>
              <p>{t(`failure.${id}.what`)}</p>
              <div className={styles.links}>
                <Reasons rules={listOf(rule)} decisions={listOf(decision)} />
                {experiment && <a href={href(`/lab/${experiment}`)}>{t('try')}</a>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Decisions() {
  const t = useT(architecture)
  const language = useLanguage()
  const query = useDecisions()
  return (
    <Section title={t('decisions')} note={t('decisions.note')} flush>
      <Ready query={query}>
        {({ decisions }) => (
          <ol className={styles.decisions}>
            {decisions.map(({ number, title, about }) => (
              <li key={number}>
                <span className={styles.number}>{number}</span>
                <div>
                  <a href={href(`/architecture/decisions/${number}`)}>{title[language]}</a>
                  <p>{about[language]}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Ready>
    </Section>
  )
}

export default function ArchitecturePage() {
  const t = useT(architecture)
  usePageMessage({ text: t('message') })
  return (
    <Page title={t('title')} code="NXARC01" sub={t('sub')}>
      <Sheet>
        <Section title={t('idea')} note={t('idea.note')}>
          <p className={styles.statement}>{t('idea.text')}</p>
        </Section>
        <Parts />
        <Boundaries />
        <Transfer />
        <Failures />
        <Decisions />
      </Sheet>
    </Page>
  )
}
