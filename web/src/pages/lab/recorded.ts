import contention from '../../../../evidence/reference/contention.json'
import recovery from '../../../../evidence/reference/recovery.json'
import { referenceRun, referenceVerdict } from '../parity/recorded'
import type { Experiment, ExperimentId } from './experiments'

/** One recorded run of the server engine. Every figure on the page comes from the file, never from this code. */
export interface RecordedRun {
  file: string
  /** What the run showed for this experiment. */
  shows: 'scenario' | 'withdrawals' | 'requests' | 'kill' | 'batches'
  values: Readonly<Record<string, string | number>>
  passed: boolean
  finishedAt: string
  commit: string
  database: string
  processors: number
  model: string
}

interface EvidenceFile {
  passed: boolean
  finishedAt: string
  commit: string
  versions: { database: string }
  hardware: { processors: number; model: string }
}

const plain = (model: string) => model.replace(/\((?:R|TM)\)/g, '')

const run = (name: string, { passed, finishedAt, commit, versions, hardware }: EvidenceFile, shows: RecordedRun['shows'], values: RecordedRun['values'] = {}): RecordedRun => ({
  file: `evidence/reference/${name}.json`,
  shows,
  values,
  passed,
  finishedAt,
  commit,
  database: versions.database,
  processors: hardware.processors,
  model: plain(hardware.model),
})

/** The answers a check of the contention run counted, for example { POSTED: 10, INSUFFICIENT_FUNDS: 90 }. */
const counted = (symbol: string): Readonly<Record<string, number>> => {
  const found = contention.checks.map(({ actual }) => actual).find((actual) => typeof actual === 'object' && symbol in actual)
  if (!found) throw new Error(`The contention run has no check that counts ${symbol}`)
  return found as unknown as Record<string, number>
}
const actualOf = (check: string): number => {
  const found = contention.checks.find((entry) => entry.check === check)
  if (typeof found?.actual !== 'number') throw new Error(`The contention run has no check "${check}"`)
  return found.actual
}

/** Runs that go further than the shared scenario of the same rule: many workers, a killed server, a killed batch. */
const FURTHER: Partial<Record<ExperimentId, () => RecordedRun>> = {
  withdrawals: () => run('contention', contention, 'withdrawals', { count: contention.observed.withdrawals.inFlightTogether, posted: counted('INSUFFICIENT_FUNDS').POSTED!, refused: counted('INSUFFICIENT_FUNDS').INSUFFICIENT_FUNDS! }),
  repeat: () => run('contention', contention, 'requests', { count: contention.observed.identicalRequests.inFlightTogether, posted: actualOf('journals with this key'), replayed: actualOf('answers that say they repeat a stored result') }),
  'lost-reply': () => run('recovery', recovery, 'kill', { count: recovery.observed['server-kill'].transfers, repeated: recovery.observed['server-kill'].repeatedByTheClient }),
  restart: () => run('recovery', recovery, 'batches', { count: recovery.observed.batches.batches.length }),
}

/** What the committed evidence of the reference engine says about an experiment. Nothing recorded gives an empty list. */
export function recordedRuns({ id, scenario }: Pick<Experiment, 'id' | 'scenario'>): readonly RecordedRun[] {
  const verdict = scenario && referenceVerdict(scenario)
  const { file, finishedAt, commit, database, processors, model } = referenceRun
  const shared: readonly RecordedRun[] = verdict ? [{ file, shows: 'scenario', values: { scenario }, passed: verdict === 'MATCH', finishedAt, commit, database, processors, model: plain(model) }] : []
  const further = FURTHER[id]?.()
  return further ? [...shared, further] : shared
}
