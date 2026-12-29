export type PartId = 'web' | 'screens' | 'api' | 'ts' | 'java' | 'rpg' | 'tab' | 'pg' | 'db2' | 'contract' | 'oracle'

export interface Part {
  /** Which engine it belongs to. Everything native waits for its first run. */
  mode?: 'SIMULATION' | 'REFERENCE' | 'PENDING'
  decisions: readonly string[]
  rules: readonly string[]
}

export const PARTS: Readonly<Record<PartId, Part>> = {
  web: { decisions: ['0009', '0010'], rules: ['CMD-REQUEST-KEY'] },
  screens: { mode: 'PENDING', decisions: ['0004'], rules: [] },
  api: { decisions: ['0002', '0005'], rules: ['CMD-IDENTITY'] },
  ts: { mode: 'SIMULATION', decisions: ['0010'], rules: ['CMD-CHECK-ORDER'] },
  java: { mode: 'REFERENCE', decisions: ['0007'], rules: ['CMD-LOCK-ORDER'] },
  rpg: { mode: 'PENDING', decisions: ['0004'], rules: ['CMD-NATIVE'] },
  tab: { mode: 'SIMULATION', decisions: ['0010'], rules: [] },
  pg: { mode: 'REFERENCE', decisions: ['0008', '0011'], rules: ['JRN-IMMUTABLE'] },
  db2: { mode: 'PENDING', decisions: ['0005', '0008'], rules: ['JRN-IMMUTABLE'] },
  contract: { decisions: ['0001'], rules: [] },
  oracle: { decisions: ['0001'], rules: [] },
}

export const isPart = (id: string | undefined): id is PartId => id !== undefined && id in PARTS

export type EdgeId = 'web-ts' | 'web-api' | 'api-java' | 'api-rpg' | 'screens-rpg' | 'ts-tab' | 'java-pg' | 'rpg-db2'

export const EDGES: Readonly<Record<EdgeId, readonly [PartId, PartId]>> = {
  'web-ts': ['web', 'ts'],
  'ts-tab': ['ts', 'tab'],
  'web-api': ['web', 'api'],
  'api-java': ['api', 'java'],
  'java-pg': ['java', 'pg'],
  'api-rpg': ['api', 'rpg'],
  'screens-rpg': ['screens', 'rpg'],
  'rpg-db2': ['rpg', 'db2'],
}

/** The way of one command through one engine, from the page down to the data. */
export const PATHS: Readonly<Record<'ts' | 'java' | 'rpg', readonly EdgeId[]>> = {
  ts: ['web-ts', 'ts-tab'],
  java: ['web-api', 'api-java', 'java-pg'],
  rpg: ['web-api', 'api-rpg', 'rpg-db2'],
}

interface Boundary {
  id: 'browser' | 'ibmi' | 'database' | 'rail' | 'contract' | 'mode'
  decision?: string
  rule?: string
}

export const BOUNDARIES: readonly Boundary[] = [
  { id: 'browser', rule: 'CMD-PAYLOAD' },
  { id: 'ibmi', decision: '0004' },
  { id: 'database', rule: 'CMD-ATOMIC' },
  { id: 'rail', rule: 'PAY-ORDER' },
  { id: 'contract', decision: '0001' },
  { id: 'mode', decision: '0002' },
]

interface Failure {
  id: 'reply' | 'engine' | 'commit' | 'conflict' | 'ibmi' | 'rail' | 'batch' | 'engines'
  rule?: string
  decision?: string
  /** Experiment of the failure lab that shows it in the browser. */
  experiment?: string
}

export const FAILURES: readonly Failure[] = [
  { id: 'reply', rule: 'CMD-IDEMPOTENCY', experiment: 'lost-reply' },
  { id: 'engine', rule: 'CMD-ATOMIC', experiment: 'interruption' },
  { id: 'commit', rule: 'CMD-OUTCOME-UNKNOWN' },
  { id: 'conflict', rule: 'CMD-RETRY', experiment: 'deadlock' },
  { id: 'ibmi', rule: 'CMD-NATIVE' },
  { id: 'rail', rule: 'PAY-ANSWER', experiment: 'unanswered' },
  { id: 'batch', rule: 'BAT-RESTART', experiment: 'restart' },
  { id: 'engines', decision: '0001' },
]
