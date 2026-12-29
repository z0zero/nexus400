import { useState } from 'react'
import type { PageProps } from '@/app/area'
import type { Scenario } from '@/engine'
import { sha256 } from '@/engine/sha256'
import { common } from '@/i18n/common.id'
import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { scenarios as titles } from '@/i18n/scenarios.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction, type Tone } from '@/lib/dock'
import { formatAccountNo } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { useQueryState } from '@/lib/router'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { Facts, type Fact } from '@/ui/Facts'
import { FieldRow, Select } from '@/ui/Field'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pick } from '@/ui/Pick'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, LoadingState, Notice } from '@/ui/States'
import { canonicalOutcome, compareOutcomes, outcomeOf, unmet, type Difference, type Json, type Outcome as Document } from './compare'
import { Comparison } from './Comparison'
import type { Part } from './document'
import { ENGINES, readEvidence, resultOf, runOf, type EngineName, type Evidence, type ParityRun, type ScenarioResult } from './evidence'
import { runLive, useLiveProgress, useLiveResults, type LiveResult } from './live'
import { mutate, MUTATIONS, type Mutation } from './mutations'
import { Outcome, type Result } from './Outcome'
import styles from './Parity.module.css'
import { count, Recorded } from './Record'
import { areaOf, fullOf, readContract, type Contract } from './scenarios'
import { liveVerdict, titleKey } from './ScenariosView'
import { Unavailable } from './Unavailable'
import { useLoaded } from './useLoaded'

type Source = EngineName | 'live'

/** What the chosen engine gave, reduced to what the page needs to say about it. */
type Finding =
  | { kind: 'none' | 'error' }
  | { kind: 'pending' | 'older'; reason?: string }
  | { kind: 'compared'; actual: Document; broken: readonly Difference[] }

function recorded(result: ScenarioResult | undefined, scenario: Scenario, expected: Document, digest: string): Finding {
  if (!result) return { kind: 'none' }
  if (result.verdict === 'PENDING') return { kind: 'pending', reason: result.reason }
  if (result.expected !== digest) return { kind: 'older' }
  // The file of a match holds digests only. Equal digests mean equal documents, so the expected one is the actual one.
  if (result.actual === digest) return { kind: 'compared', actual: expected, broken: [] }
  return result.document ? { kind: 'compared', actual: result.document, broken: unmet(scenario, result.document) } : { kind: 'none' }
}

const lived = (result: LiveResult | undefined): Finding => (!result ? { kind: 'none' } : result === 'ERROR' ? { kind: 'error' } : { kind: 'compared', actual: result.outcome, broken: result.broken })

/** The calculation of the scenario in words, and the figures it states without any engine. */
function About({ contract: { scenario, expected } }: { contract: Contract }) {
  const t = useT(parity)
  const name = useNames()
  const word = useT(common)
  const { ledger = {}, gl = {}, journalCount } = scenario.anchors ?? {}
  const facts: (Fact | false)[] = [
    ...Object.entries(ledger).map(([account, amount]) => ({ label: formatAccountNo(account), value: formatMoneyWithSymbol(amount, expected.accounts.find(({ accountNo }) => accountNo === account)?.currency ?? 'IDR') })),
    ...Object.entries(gl).map(([key, amount]) => {
      const [branch = '', code = '', currency = 'IDR'] = key.split('/')
      return { label: `${name('gl', code)} ${code}, ${name('branch', branch)}`, value: `${/[1-9]/.test(amount) ? `${word(amount.startsWith('-') ? 'credit' : 'debit')} ` : ''}${formatMoneyWithSymbol(amount.replace('-', ''), currency)}` }
    }),
    journalCount !== undefined && { label: t('detail.journals'), value: count(journalCount) },
  ]
  return (
    <Section title={t('detail.contract')} note={t('detail.quoted')}>
      <p className={styles.prose} lang="en">
        {scenario.description}
      </p>
      {facts.some(Boolean) && (
        <>
          <h3 className={styles.heading}>{t('detail.byHand')}</h3>
          <Facts items={facts} />
        </>
      )}
    </Section>
  )
}

interface Choice {
  source: Source
  result: Result
  run?: ParityRun
}

function Choose({ choices, selected, onSelect }: { choices: readonly Choice[]; selected: Source; onSelect: (source: Source) => void }) {
  const t = useT(parity)
  const name = ({ source }: Choice) => t(`engine.${source}`)
  const columns: readonly Column<Choice>[] = [
    { id: 'engine', header: t('engine'), slot: 'primary', width: '32%', cell: (choice) => <Pick aria-pressed={choice.source === selected} onClick={() => onSelect(choice.source)}>{name(choice)}</Pick>, brief: (choice) => <strong>{name(choice)}</strong> },
    { id: 'class', header: t('class'), slot: 'meta', width: '26%', cell: ({ run }) => (run ? t(`class.${run.evidenceClass}`) : t('class.none')) },
    { id: 'result', header: t('result'), slot: 'status', width: '18%', cell: ({ result }) => <Outcome result={result} /> },
    { id: 'recorded', header: t('recorded'), cell: ({ run, result }) => run && result !== 'PENDING' && <Recorded of={run} /> },
  ]
  return (
    <Section title={t('detail.choose')} note={t('detail.choose.note')} flush>
      <LedgerTable caption={t('detail.choose')} columns={columns} rows={choices} rowKey={({ source }) => source} rowName={name} currentKey={selected} onOpen={({ source }) => onSelect(source)} />
    </Section>
  )
}

const LISTED = 12
const plain = (value: Json) => (value === undefined ? '–' : typeof value === 'string' ? value : JSON.stringify(value))

function Differences({ title, items }: { title: string; items: readonly Difference[] }) {
  const t = useT(parity)
  if (items.length === 0) return null
  const text = (value: Json) => <span className={styles.digest}>{plain(value)}</span>
  const columns: readonly Column<Difference>[] = [
    { id: 'place', header: t('place'), slot: 'primary', width: '50%', cell: ({ path }) => <span className={styles.digest}>{path}</span> },
    { id: 'expected', header: t('expected'), slot: 'meta', width: '25%', cell: ({ expected }) => text(expected), brief: ({ expected }) => <>{t('expected')} {text(expected)}</> },
    { id: 'actual', header: t('actual'), slot: 'metaEnd', width: '25%', cell: ({ actual }) => text(actual), brief: ({ actual }) => <>{t('actual')} {text(actual)}</> },
  ]
  return (
    <div className={styles.found}>
      <h3 className={styles.heading}>{title}</h3>
      <LedgerTable caption={title} columns={columns} rows={items.slice(0, LISTED)} rowKey={({ path }) => path} rowName={({ path }) => path} />
      {items.length > LISTED && <p className="help">{t('differences.more', { count: items.length - LISTED })}</p>}
    </div>
  )
}

interface VerdictProps {
  source: Source
  finding: Finding
  differences: readonly Difference[]
  digests: { expected: string; actual?: string }
  changed: boolean
  fresh: boolean
}

function Verdict({ source, finding, differences, digests, changed, fresh }: VerdictProps) {
  const t = useT(parity)
  const engine = t(`engine.${source}`)
  if (finding.kind !== 'compared') {
    const tone = finding.kind === 'error' ? 'unknown' : 'wait'
    return (
      <Notice tone={tone} title={t(`verdict.${finding.kind}`, { engine })} takeFocus={fresh} actions={source === 'native' && <LinkButton to="/parity?view=native">{t('verdict.pending.steps')}</LinkButton>}>
        <p>{t(`verdict.${finding.kind}.body`)}</p>
        {'reason' in finding && finding.reason && (
          <p className={styles.digest} lang="en">
            {finding.reason}
          </p>
        )}
      </Notice>
    )
  }
  const matches = differences.length === 0 && finding.broken.length === 0
  const title = changed ? t(matches ? 'verdict.missed' : 'verdict.changed') : matches ? t('verdict.match', { engine }) : t('verdict.differs', { engine, count: differences.length + finding.broken.length })
  const body = changed ? 'verdict.changed.body' : !matches ? 'verdict.differs.body' : source === 'live' ? 'verdict.match.live' : 'verdict.match.recorded'
  return (
    <>
      <Notice key={title} tone={changed ? (matches ? 'fail' : 'wait') : matches ? 'posted' : 'fail'} title={title} takeFocus={fresh}>
        <p>{t(body)}</p>
      </Notice>
      <dl className={styles.digests}>
        <dt>{t('digest.expected')}</dt>
        <dd>{digests.expected}</dd>
        <dt>{t('digest.actual')}</dt>
        <dd>{digests.actual}</dd>
      </dl>
      <Differences title={t('differences')} items={differences} />
      <Differences title={t('broken')} items={finding.broken} />
    </>
  )
}

function Mutate({ actual, chosen, onChoose }: { actual: Document; chosen: Mutation | undefined; onChoose: (mutation: Mutation | undefined) => void }) {
  const t = useT(parity)
  return (
    <Section title={t('mutate')} note={t('mutate.note')}>
      <FieldRow id="parity-change" label={t('mutate.label')}>
        <Select id="parity-change" value={chosen ?? ''} onChange={({ target }) => onChoose(MUTATIONS.find((mutation) => mutation === target.value))}>
          <option value="">{t('mutate.none')}</option>
          {MUTATIONS.filter((mutation) => mutate(actual, mutation)).map((mutation) => (
            <option key={mutation} value={mutation}>
              {t(`mutate.${mutation}`)}
            </option>
          ))}
        </Select>
      </FieldRow>
    </Section>
  )
}

const PART_OF: Readonly<Record<Mutation, Part>> = { balance: 'balances', amount: 'journals', side: 'journals', error: 'steps', field: 'steps', status: 'steps', items: 'batches' }
const TONES: Readonly<Record<Result, Tone | undefined>> = { MATCH: 'ok', PASSED: 'ok', DIFFERS: 'fail', FAILED: 'fail', PENDING: 'wait', ERROR: 'unknown', none: undefined, notRun: undefined }

function ScenarioView({ contract, evidence }: { contract: Contract; evidence: Evidence }) {
  const t = useT(parity)
  const title = useT(titles)
  const [query, update] = useQueryState()
  const [mutation, setMutation] = useState<Mutation>()
  const [runs, setRuns] = useState(0)
  const { id } = contract.scenario
  const live = useLiveResults()[id]
  const busy = useLiveProgress() !== undefined
  const expected = outcomeOf(contract.expected)
  const digest = sha256(canonicalOutcome(contract.expected))

  const choices: readonly Choice[] = [
    ...ENGINES.map((source): Choice => {
      const run = runOf(evidence, source)
      return { source, run, result: resultOf(run, id)?.verdict ?? 'none' }
    }),
    { source: 'live', result: liveVerdict(live) },
  ]
  const has = (source: Source) => choices.some((choice) => choice.source === source && (choice.result === 'MATCH' || choice.result === 'DIFFERS'))
  const source = choices.find((choice) => choice.source === query.engine)?.source ?? (['reference', 'simulation', 'oracle', 'stand-in'] as const).find(has) ?? 'live'
  const finding = source === 'live' ? lived(live) : recorded(resultOf(runOf(evidence, source), id), contract.scenario, expected, digest)
  const altered = finding.kind === 'compared' && mutation ? mutate(finding.actual, mutation) : undefined
  const actual = finding.kind === 'compared' ? (altered?.outcome ?? finding.actual) : undefined
  const differences = actual ? compareOutcomes(expected, actual) : []

  const choose = (next: Source) => {
    setMutation(undefined)
    update({ engine: next })
  }
  const change = (next: Mutation | undefined) => {
    setMutation(next)
    // The part that holds the changed value, so that the mark is in sight.
    if (next) update({ part: PART_OF[next], page: undefined })
  }
  const run = async () => {
    await runLive([id])
    choose('live')
    setRuns((all) => all + 1)
  }
  const { result } = choices.find((choice) => choice.source === source)!
  const compared = result === 'MATCH' ? 'verdict.match' : 'verdict.differs'
  const about = { text: t(finding.kind === 'compared' ? compared : `verdict.${finding.kind}`, { engine: t(`engine.${source}`), count: differences.length }), tone: TONES[result] }
  usePageMessage(altered ? { text: t(differences.length > 0 ? 'verdict.changed' : 'verdict.missed'), tone: differences.length > 0 ? 'wait' : 'fail' } : result === 'none' || result === 'notRun' ? { text: t('message.ready') } : about)
  usePrimaryAction({ label: t(live ? 'detail.again' : 'detail.run'), run: () => void run(), busy })
  const next = evidence.scenarios[evidence.scenarios.findIndex((scenario) => scenario.id === id) + 1]
  return (
    <Sheet busy={busy}>
      <About contract={contract} />
      <Choose choices={choices} selected={source} onSelect={choose} />
      <Section title={t('result')} note={t(`engine.${source}.what`)}>
        <Verdict key={runs} source={source} finding={finding} differences={differences} digests={{ expected: digest, actual: actual && sha256(canonicalOutcome(actual)) }} changed={altered !== undefined} fresh={runs > 0 && source === 'live' && !mutation} />
      </Section>
      {finding.kind === 'compared' && <Mutate actual={finding.actual} chosen={mutation} onChoose={change} />}
      <Section title={t('document')} note={t('document.note')} flush>
        <Comparison expected={expected} actual={actual} steps={contract.scenario.steps} />
      </Section>
      <Section title={t('scenarios')}>
        <ButtonRow>
          {next && <LinkButton to={`/parity/${next.id}`}>{t('detail.next', { name: title(titleKey(next.id)) })}</LinkButton>}
          <LinkButton to={`/parity?area=${areaOf(contract.scenario) ?? 'all'}`}>{t('detail.all')}</LinkButton>
        </ButtonRow>
      </Section>
    </Sheet>
  )
}

function Missing() {
  const t = useT(parity)
  return (
    <Page title={t('scenario')} code="NXPAR02">
      <Sheet>
        <EmptyState title={t('detail.missing')} action={<LinkButton to="/parity">{t('title')}</LinkButton>}>
          {t('detail.missing.body')}
        </EmptyState>
      </Sheet>
    </Page>
  )
}

function Loader({ id }: { id: string }) {
  const t = useT(parity)
  const title = useT(titles)
  const [load] = useState(() => async () => {
    const [contract, evidence] = await Promise.all([readContract(id), readEvidence()])
    return { contract, evidence }
  })
  const { data, failed, retry } = useLoaded(load)
  if (data && !data.contract) return <Missing />
  const area = data?.contract && areaOf(data.contract.scenario)
  return (
    <Page title={titleKey(id) in titles.en ? title(titleKey(id)) : t('scenario')} code="NXPAR02" sub={area && t('detail.sub', { id, area: t(`area.${area}`) })}>
      {data?.contract ? <ScenarioView contract={data.contract} evidence={data.evidence} /> : <Sheet busy={!failed}>{failed ? <Unavailable onRetry={retry} /> : <LoadingState />}</Sheet>}
    </Page>
  )
}

export default function ScenarioPage({ params }: PageProps) {
  const id = fullOf(params.scenario ?? '')
  return <Loader key={id} id={id} />
}
