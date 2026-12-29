import { sha256 } from '@/engine/sha256'
import type { Difference, Outcome } from './compare'

/** The committed evidence files, as text, so that the page can check their digests itself. */
const files = import.meta.glob<string>('../../../../evidence/*/*.json', { query: '?raw', import: 'default' })
const index = import.meta.glob<string>('../../../../evidence/index.json', { query: '?raw', import: 'default' })
const ROOT = '../../../../'

export const ENGINES = ['oracle', 'simulation', 'reference', 'stand-in', 'native'] as const
export type EngineName = (typeof ENGINES)[number]
export type Verdict = 'MATCH' | 'DIFFERS' | 'PENDING'
export type EvidenceClass = 'ORACLE' | 'SIMULATION' | 'REFERENCE' | 'INTERPRETED_STAND_IN' | 'NATIVE' | 'TESTS'

/** What tools/evidence/index.mjs writes about a file. A log has a digest only. */
export interface Entry {
  path: string
  bytes: number
  sha256: string
  evidence?: string
  evidenceClass?: EvidenceClass | null
  result?: string | null
  finishedAt?: string | null
  commit?: string | null
  contract?: 'CURRENT' | 'OLDER'
}

export interface ScenarioEntry {
  id: string
  title: string
  tags: readonly string[]
  steps: number
}

interface Heading {
  evidence: string
  startedAt?: string
  finishedAt: string
  commit: string
  command: string
  environment?: Readonly<Record<string, string | number>>
  /** The measurements of the reference mode name their machine in three parts. */
  versions?: Readonly<Record<string, string>>
  hardware?: Readonly<Record<string, string | number>>
  loadAverage?: { before: readonly number[]; after: readonly number[] }
}

export interface ScenarioResult {
  scenario: string
  /** SHA-256 of the expected document and of the one the engine gave. */
  expected: string
  actual?: string
  verdict: Verdict
  reason?: string
  differences?: readonly Difference[]
  findings?: readonly string[]
  /** Kept when it differs. A match is the expected document. */
  document?: Outcome
}

export interface ParityRun extends Heading {
  evidence: 'parity'
  engine: EngineName
  evidenceClass: EvidenceClass
  engineCommand: string | null
  product: { name: string; version: string } | null
  verdict: Verdict
  summary: { scenarios: number; match: number; differs: number; pending: number }
  results: readonly ScenarioResult[]
}

export interface Check {
  check: string
  expected: unknown
  actual: unknown
  passed: boolean
}

interface Checked extends Heading {
  passed: boolean
  checks: readonly Check[]
}

interface Interruption {
  clients: number
  transfers: number
  answeredAtTheFirstAttempt: number
  repeatedByTheClient: number
  ofThesePostedBeforeTheRepetition: number
}

export interface Recovery extends Checked {
  observed: { 'database-stop': Interruption; 'server-kill': Interruption; batches: { batches: readonly string[]; journals: number } }
}

export interface Contention extends Checked {
  observed: { withdrawals: { inFlightTogether: number; seconds: number }; identicalRequests: { inFlightTogether: number; seconds: number } }
}

export interface Level {
  clients: number
  accounts: string
  seconds: number
  posted: number
  postedPerSecond: number
  milliseconds: { p50: number; p95: number; p99: number; max: number }
}

export interface Benchmark extends Checked {
  /** The share is that of other work, measured for five seconds before the run. */
  observed: { processorsBusyBeforeTheRun: number; fundedAccounts: number; warmUpSeconds: number; levels: readonly Level[] }
}

export interface DataProfile extends Heading {
  profile: string
  passed: boolean
  size: { customers: number; accounts: number; transactions: number }
  measured: { rows: number; 'generate first': { seconds: number }; load: { seconds: Readonly<Record<string, number>>; databaseBytes: number }; reconcileSeconds: readonly number[] }
}

export interface TestRun extends Heading {
  suite: string
  passed: boolean
  suiteCommand: string
  counts: { tests: number; passed: number; failed: number; skipped: number }
}

export type Document = Heading & { readonly [key: string]: unknown }

export interface EvidenceFile {
  entry: Entry
  /** The text has the SHA-256 that the index names. A log is not part of the application, so nothing is known about it. */
  intact: boolean | undefined
  document: Document | undefined
}

export interface Evidence {
  contracts: string
  scenarios: readonly ScenarioEntry[]
  files: readonly EvidenceFile[]
}

export function fileOf<Kind extends Heading>(evidence: Evidence, path: string): Kind | undefined {
  return evidence.files.find(({ entry }) => entry.path === `evidence/${path}.json`)?.document as Kind | undefined
}

export const runOf = (evidence: Evidence, engine: EngineName): ParityRun | undefined => fileOf<ParityRun>(evidence, `parity/${engine}`)

export function resultOf(run: ParityRun | undefined, scenario: string): ScenarioResult | undefined {
  return run?.results.find((result) => result.scenario === scenario)
}

/** Reads one listed file. A file that was changed after the index was written is still shown, with that said beside it. */
async function read(entry: Entry): Promise<EvidenceFile> {
  const text = await files[ROOT + entry.path]?.()
  if (text === undefined) return { entry, intact: undefined, document: undefined }
  const document = JSON.parse(text) as Partial<Document>
  return { entry, intact: sha256(text) === entry.sha256, document: typeof document.evidence === 'string' ? (document as Document) : undefined }
}

let loaded: Promise<Evidence> | undefined

/** A failed download is not kept, so the next call tries again. */
export function readEvidence(): Promise<Evidence> {
  loaded ??= load().catch((error: unknown) => {
    loaded = undefined
    throw error
  })
  return loaded
}

async function load(): Promise<Evidence> {
  const listed = JSON.parse((await index[`${ROOT}evidence/index.json`]?.()) ?? '{"contracts":"","scenarios":[],"files":[]}') as { contracts: string; scenarios: ScenarioEntry[]; files: Entry[] }
  return { ...listed, files: await Promise.all(listed.files.map(read)) }
}
