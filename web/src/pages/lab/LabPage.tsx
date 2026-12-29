import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { lab } from '@/i18n/lab.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { href, navigate } from '@/lib/router'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { useRowText } from '@/ui/rowText'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { TwoLines } from '@/ui/TwoLines'
import { recordedRuns } from './recorded'
import { ALL, EXPERIMENTS, type Experiment } from './experiments'
import styles from './Lab.module.css'
import { useResults, useRunner } from './results'
import { Verdict } from './Verdict'

const pathOf = ({ id }: Experiment) => `/lab/${id}`

/** Which engine an experiment has evidence from. The browser is always one, the reference only with a recorded run. */
function EvidenceClass({ experiment }: { experiment: Experiment }) {
  const t = useT(lab)
  const word = useT(common)
  const recorded = recordedRuns(experiment).some(({ passed }) => passed)
  return <TwoLines second={recorded && word('mode.REFERENCE')}>{experiment.basis === 'MODEL' ? t('evidence.model') : word('mode.SIMULATION')}</TwoLines>
}

/** A link in the table. On small screens the whole row is the button, so the name is only text there. */
function Name({ experiment }: { experiment: Experiment }) {
  const title = useT(lab)(`${experiment.id}.title`)
  return useRowText() ? <strong>{title}</strong> : <a href={href(pathOf(experiment))}>{title}</a>
}

export default function LabPage() {
  const t = useT(lab)
  const results = useResults()
  const { running, run } = useRunner()
  const tried = Object.values(results)
  const held = tried.filter((result) => result !== 'ERROR' && result.held).length
  usePageMessage(tried.length === 0 ? { text: t('message.none') } : { text: t('message', { held, tried: tried.length }), tone: held === tried.length ? 'ok' : 'fail' })
  usePrimaryAction({ label: t('run.all', { count: ALL.length }), run: () => void run(ALL), busy: running })
  const columns: readonly Column<Experiment>[] = [
    { id: 'experiment', header: t('experiment'), slot: 'primary', width: '36%', cell: (experiment) => <TwoLines second={t(`${experiment.id}.breaks`)}><Name experiment={experiment} /></TwoLines> },
    { id: 'rule', header: t('col.rule'), width: '29%', cell: ({ id }) => t(`${id}.rule`) },
    { id: 'evidence', header: t('col.evidence'), slot: 'meta', width: '19%', cell: (experiment) => <EvidenceClass experiment={experiment} /> },
    { id: 'result', header: t('col.result'), slot: 'status', width: '16%', cell: ({ id }) => <Verdict id={id} /> },
  ]
  return (
    <Page title={t('title')} code="NXLAB01" sub={t('sub')} tools={<ProvenanceTag mode="SIMULATION" />}>
      <Sheet busy={running}>
        {EXPERIMENTS.map(({ group, experiments }) => (
          <Section key={group} title={t(`group.${group}`)} note={t(`group.${group}.note`)} flush>
            <LedgerTable caption={t(`group.${group}`)} columns={columns} rows={experiments} rowKey={({ id }) => id} rowName={({ id }) => t(`${id}.title`)} onOpen={(experiment) => navigate(pathOf(experiment))} />
          </Section>
        ))}
        <Section title={t('limits')} note={t('limits.note')}>
          <div className={styles.prose}>
            <p>{t('limits.order')}</p>
            <p>{t('limits.model')}</p>
            <p>{t('limits.server')}</p>
          </div>
        </Section>
      </Sheet>
    </Page>
  )
}
