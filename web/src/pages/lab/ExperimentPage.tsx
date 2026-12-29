import { useState } from 'react'
import type { PageProps } from '@/app/area'
import { batch } from '@/i18n/batch.id'
import { useLanguage, useT } from '@/i18n/core'
import { lab } from '@/i18n/lab.id'
import { nav } from '@/i18n/nav.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDate } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { RuleLink } from '@/ui/RuleLink'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Notice } from '@/ui/States'
import { EvidenceSection } from './Evidence'
import { ALL, DATE, experimentOf, FAILING_STEP, NEXT_DATE, type Experiment, type ExperimentId, type Place } from './experiments'
import styles from './Lab.module.css'
import { Readings } from './Readings'
import { useResults, useRunner } from './results'
import { Steps } from './Steps'

const PLACES: Readonly<Record<Place, { path: string; name: 'transfer' | 'reconciliation' | 'batch' | 'journal' | 'approvals' | 'audit' }>> = {
  transfer: { path: '/transfer', name: 'transfer' },
  reconciliation: { path: '/reconciliation', name: 'reconciliation' },
  batch: { path: '/batch', name: 'batch' },
  journal: { path: '/journal', name: 'journal' },
  approvals: { path: '/approvals', name: 'approvals' },
  audit: { path: '/audit/seals', name: 'audit' },
}

/** The rule of the contract that each experiment tries to break. */
const RULES: Readonly<Record<ExperimentId, string>> = {
  interruption: 'CMD-ATOMIC',
  'lost-reply': 'CMD-OUTCOME-UNKNOWN',
  unanswered: 'PAY-ANSWER',
  restart: 'BAT-RESTART',
  repeat: 'CMD-IDEMPOTENCY',
  changed: 'CMD-IDEMPOTENCY',
  withdrawals: 'CMD-LOCK-ORDER',
  'self-approval': 'CTL-DECISION',
  unbalanced: 'JRN-BALANCE',
  seal: 'BAT-SEAL',
  deadlock: 'CMD-RETRY',
  'closed-day': 'CMD-OPEN-DAY',
}

/** Values every text of the experiment may name. */
function useValues({ amounts }: Experiment): Readonly<Record<string, string>> {
  const language = useLanguage()
  const step = useT(batch)(`step.${FAILING_STEP}`)
  return { ...Object.fromEntries(Object.entries(amounts).map(([name, amount]) => [name, formatMoneyWithSymbol(amount, 'IDR')])), date: formatDate(DATE, language), next: formatDate(NEXT_DATE, language), step }
}

function Observed({ experiment, values, fresh }: { experiment: Experiment; values: Readonly<Record<string, string>>; fresh: boolean }) {
  const t = useT(lab)
  const result = useResults()[experiment.id]
  if (!result) return <p className={styles.waiting}>{t('observed.none')}</p>
  if (result === 'ERROR')
    return (
      <Notice tone="unknown" title={t('error')} takeFocus={fresh}>
        <p>{t('error.body')}</p>
      </Notice>
    )
  return (
    <>
      <Notice tone={result.held ? 'posted' : 'fail'} title={t(result.held ? 'held' : 'broken')} takeFocus={fresh}>
        <p>{t(result.held ? `${experiment.id}.proof` : 'broken.body')}</p>
      </Notice>
      <h3 className={styles.heading}>{t('steps')}</h3>
      <Steps id={experiment.id} steps={result.steps} values={values} />
      <h3 className={styles.heading}>{t('readings')}</h3>
      <Readings observation={result} caption={t('readings')} />
    </>
  )
}

function ExperimentSheet({ experiment }: { experiment: Experiment }) {
  const t = useT(lab)
  const page = useT(nav)
  const { id, place } = experiment
  const values = useValues(experiment)
  const result = useResults()[id]
  const { running, run } = useRunner()
  const [runs, setRuns] = useState(0)
  const start = async () => {
    await run([experiment])
    setRuns((count) => count + 1)
  }
  usePageMessage(!result ? { text: t('message.ready') } : result === 'ERROR' ? { text: t('error'), tone: 'unknown' } : { text: t(result.held ? 'held' : 'broken'), tone: result.held ? 'ok' : 'fail' })
  usePrimaryAction({ label: result ? t('run.again') : t(`${id}.action`), run: () => void start(), busy: running })
  const next = ALL[ALL.indexOf(experiment) + 1]
  return (
    <Page title={t(`${id}.title`)} code="NXLAB02" sub={t(experiment.basis === 'MODEL' ? 'experiment.sub.MODEL' : 'experiment.sub')} tools={<ProvenanceTag mode="SIMULATION" />}>
      <Sheet busy={running}>
        <Section title={t('hypothesis')}>
          <p className={styles.statement}>{t(`${id}.hypothesis`, values)}</p>
        </Section>
        <Section title={t('plan')} note={t('plan.note')}>
          <p className={styles.prose}>{t(`${id}.plan`, values)}</p>
        </Section>
        <Section title={t('observed')} note={result && result !== 'ERROR' ? t('observed.note') : undefined}>
          <Observed key={runs} experiment={experiment} values={values} fresh={runs > 0} />
        </Section>
        <Section title={t('rule')} note={<>{t('rule.note')} <RuleLink rule={RULES[id]} /></>}>
          <p className={styles.statement}>{t(`${id}.rule`)}</p>
          <p className={styles.prose}>{t(`${id}.how`)}</p>
          <ButtonRow>
            {next ? <LinkButton to={`/lab/${next.id}`}>{t('next', { name: t(`${next.id}.title`) })}</LinkButton> : <LinkButton to="/lab">{t('all')}</LinkButton>}
            <LinkButton to={PLACES[place].path}>{t('place', { page: page(PLACES[place].name) })}</LinkButton>
          </ButtonRow>
        </Section>
        <EvidenceSection experiment={experiment} seen={result !== undefined && result !== 'ERROR'} />
      </Sheet>
    </Page>
  )
}

export default function ExperimentPage({ params }: PageProps) {
  const t = useT(lab)
  const id = params.experiment ?? ''
  const experiment = experimentOf(id)
  if (experiment) return <ExperimentSheet key={id} experiment={experiment} />
  return (
    <Page title={t('experiment')} code="NXLAB02">
      <Sheet>
        <EmptyState title={t('missing')} action={<LinkButton to="/lab">{t('title')}</LinkButton>}>
          {t('missing.body')}
        </EmptyState>
      </Sheet>
    </Page>
  )
}
