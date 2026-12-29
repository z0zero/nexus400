import { useState } from 'react'
import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { scenarios as titles } from '@/i18n/scenarios.id'
import { href, navigate, useQueryState } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { SelectFilter } from '@/ui/FilterBar'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pick } from '@/ui/Pick'
import { useRowText } from '@/ui/rowText'
import { Section } from '@/ui/Sheet'
import { Notice } from '@/ui/States'
import { TwoLines } from '@/ui/TwoLines'
import { ENGINES, resultOf, runOf, type EngineName, type Evidence, type EvidenceFile, type ParityRun, type ScenarioEntry, type Document } from './evidence'
import { holds, useLiveResults, type LiveResult } from './live'
import { Outcome, tallyOf, TallyBrief, TallyWord, type Result } from './Outcome'
import styles from './Parity.module.css'
import { Recorded, RecordDialog } from './Record'
import { AREAS, areaOf, shortOf, type AreaName } from './scenarios'

const LIST = 'parity-scenarios'
const CHOICE = 'parity-area'

export const liveVerdict = (result: LiveResult | undefined): Result => (!result ? 'notRun' : result === 'ERROR' ? 'ERROR' : holds(result) ? 'MATCH' : 'DIFFERS')
/** The key of a title is the short number of the scenario. */
export const titleKey = (id: string) => shortOf(id) as keyof (typeof titles)['en']

interface EngineRow {
  engine: EngineName
  run: ParityRun | undefined
}

function Engines({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const [shown, setShown] = useState<EngineRow>()
  const rows = ENGINES.map((engine): EngineRow => ({ engine, run: runOf(evidence, engine) }))
  const file = evidence.files.find(({ entry }) => entry.path === `evidence/parity/${shown?.engine}.json`) as (EvidenceFile & { document: Document }) | undefined
  const name = ({ engine }: EngineRow) => t(`engine.${engine}`)
  const columns: readonly Column<EngineRow>[] = [
    { id: 'engine', header: t('engine'), slot: 'primary', width: '42%', cell: (row) => <TwoLines second={t(`engine.${row.engine}.what`)}>{row.run ? <Pick onClick={() => setShown(row)}>{name(row)}</Pick> : name(row)}</TwoLines>, brief: (row) => <strong>{name(row)}</strong> },
    { id: 'class', header: t('class'), slot: 'meta', width: '16%', cell: ({ run }) => run && t(`class.${run.evidenceClass}`) },
    { id: 'result', header: t('result'), slot: 'status', width: '20%', cell: ({ run }) => (run ? <TallyWord tally={run.summary} of={run.summary.scenarios} /> : <Outcome result="none" />) },
    { id: 'recorded', header: t('recorded'), width: '22%', cell: ({ run }) => run && run.verdict !== 'PENDING' && <Recorded of={run} /> },
  ]
  return (
    <Section title={t('engines')} note={t('engines.note')} flush>
      <LedgerTable caption={t('engines')} columns={columns} rows={rows} rowKey={({ engine }) => engine} rowName={name} onOpen={setShown} canOpen={({ run }) => run !== undefined} />
      {shown && file && <RecordDialog name={name(shown)} file={file} limits={[t(`engine.${shown.engine}.what`)]} onClose={() => setShown(undefined)} />}
    </Section>
  )
}

function Live({ count }: { count: number }) {
  const t = useT(parity)
  const results = Object.values(useLiveResults())
  const match = results.filter((result) => liveVerdict(result) === 'MATCH').length
  const differs = results.length - match
  return (
    <Section title={t('live')} note={t('live.note')}>
      {results.length === 0 ? (
        <p className={styles.prose}>{t('live.body', { count })}</p>
      ) : (
        <Notice tone={differs > 0 ? 'fail' : 'posted'} title={t(differs > 0 ? 'live.differs' : match === count ? 'live.match' : 'live.partly', { match, differs, count })}>
          <p>{t(differs > 0 ? 'live.differs.body' : 'live.compared')}</p>
        </Notice>
      )}
    </Section>
  )
}

interface AreaRow {
  area: AreaName
  scenarios: readonly ScenarioEntry[]
}

function Areas({ evidence, area: current, onArea }: { evidence: Evidence; area: AreaName | undefined; onArea: (area: AreaName) => void }) {
  const t = useT(parity)
  const rows = AREAS.map((area): AreaRow => ({ area, scenarios: evidence.scenarios.filter((scenario) => areaOf(scenario) === area) }))
  const tally = ({ scenarios }: AreaRow, engine: EngineName) => tallyOf(scenarios.map(({ id }) => resultOf(runOf(evidence, engine), id)?.verdict))
  const name = ({ area }: AreaRow) => t(`area.${area}`)
  /** On a phone an engine counts for an area when all of its scenarios match. */
  const engines = (row: AreaRow) => {
    const all = ENGINES.map((engine) => tally(row, engine))
    return { match: all.filter(({ match }) => match === row.scenarios.length).length, differs: all.filter(({ differs }) => differs > 0).length, pending: all.filter(({ differs, match }) => differs === 0 && match < row.scenarios.length).length }
  }
  const columns: readonly Column<AreaRow>[] = [
    { id: 'area', header: t('area'), slot: 'primary', width: '24%', cell: (row) => <Pick onClick={() => onArea(row.area)}>{name(row)}</Pick>, brief: name },
    ...ENGINES.map((engine): Column<AreaRow> => ({ id: engine, header: t(`engine.${engine}`), cell: (row) => <TallyWord tally={tally(row, engine)} of={row.scenarios.length} short /> })),
  ]
  const narrow: Column<AreaRow> = { id: 'all', header: t('result'), slot: 'status', cell: () => null, brief: (row) => <TallyBrief {...engines(row)} /> }
  return (
    <Section title={t('areas')} note={t('areas.note')} flush>
      <LedgerTable caption={t('areas')} columns={useRowsOfPhone(columns, narrow)} rows={rows} rowKey={({ area }) => area} rowName={name} currentKey={current} onOpen={({ area }) => onArea(area)} />
    </Section>
  )
}

/** On a phone the row has one summary in place of a column for each engine. */
function useRowsOfPhone<Row>(columns: readonly Column<Row>[], summary: Column<Row>): readonly Column<Row>[] {
  return useMedia(NARROW) ? [columns[0]!, summary] : columns
}

/** A link in the table. On small screens the whole row is the button, so the name is only text there. */
function Name({ id }: { id: string }) {
  const title = useT(titles)(titleKey(id))
  return useRowText() ? <strong>{title}</strong> : <a href={href(`/parity/${id}`)}>{title}</a>
}

function List({ evidence, area, onArea }: { evidence: Evidence; area: AreaName | undefined; onArea: (area: AreaName | undefined) => void }) {
  const t = useT(parity)
  const title = useT(titles)
  const live = useLiveResults()
  const rows = evidence.scenarios.filter((scenario) => !area || areaOf(scenario) === area)
  const verdict = ({ id }: ScenarioEntry, engine: EngineName) => resultOf(runOf(evidence, engine), id)?.verdict
  const columns: readonly Column<ScenarioEntry>[] = [
    { id: 'scenario', header: t('scenario'), slot: 'primary', width: '34%', cell: ({ id, steps }) => <TwoLines second={<><span className="mono">{shortOf(id)}</span>, {t('scenario.steps', { count: steps })}</>}><Name id={id} /></TwoLines> },
    ...ENGINES.map((engine): Column<ScenarioEntry> => ({ id: engine, header: t(`engine.${engine}`), width: '11%', cell: (row) => <Outcome result={verdict(row, engine) ?? 'none'} /> })),
    { id: 'live', header: t('engine.live'), width: '11%', cell: ({ id }) => <Outcome result={liveVerdict(live[id])} /> },
  ]
  const narrow: Column<ScenarioEntry> = { id: 'all', header: t('result'), slot: 'status', cell: () => null, brief: (row) => <TallyBrief {...tallyOf(ENGINES.map((engine) => verdict(row, engine)))} /> }
  return (
    <div id={LIST}>
      <Section title={t('scenarios')} note={t('scenarios.note', { count: rows.length })} flush>
        <div className={styles.filter}>
          <SelectFilter id={CHOICE} label={t('area')} all={t('scenarios.all')} value={area} options={AREAS.map((value) => ({ value, label: t(`area.${value}`) }))} onChange={(value) => onArea(value as AreaName | undefined)} />
        </div>
        <LedgerTable caption={t('scenarios')} columns={useRowsOfPhone(columns, narrow)} rows={rows} rowKey={({ id }) => id} rowName={({ id }) => title(titleKey(id))} onOpen={({ id }) => navigate(`/parity/${id}`)} />
      </Section>
    </div>
  )
}

export function ScenariosView({ evidence }: { evidence: Evidence }) {
  const [query, update] = useQueryState()
  // One area at a time can be read. All of them are one choice away.
  const area = query.area === 'all' ? undefined : (AREAS.find((one) => one === query.area) ?? AREAS[0])
  const show = (next: AreaName | undefined) => update({ area: next ?? 'all' })
  return (
    <>
      <Engines evidence={evidence} />
      <Live count={evidence.scenarios.length} />
      <Areas
        evidence={evidence}
        area={area}
        onArea={(next) => {
          show(next)
          // The list stands below this table, so the choice would have no visible effect without this.
          document.getElementById(LIST)?.scrollIntoView({ block: 'start' })
          document.getElementById(CHOICE)?.focus({ preventScroll: true })
        }}
      />
      <List evidence={evidence} area={area} onArea={show} />
    </>
  )
}
