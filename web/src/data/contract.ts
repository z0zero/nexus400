import type { components, paths } from './api'

/** Everything here is derived from the REST contract, so a changed endpoint breaks the build, not the demo. */
export type Schemas = components['schemas']

type Prefix = '/api/v1/'
type ReadPath = { [P in keyof paths]: paths[P] extends { get: object } ? P : never }[keyof paths]
type Strip<P> = P extends `${Prefix}${infer Name}` ? Name : never
type ReadOf<R extends string> = `${Prefix}${R}` extends keyof paths ? (paths[`${Prefix}${R}`] extends { get: infer G } ? G : never) : never
type Json<T> = T extends { responses: { 200: { content: { 'application/json': infer D } } } } ? D : never
type Part<T, K extends string> = T extends { parameters: infer P } ? (P extends { [Key in K]?: infer V } ? ([NonNullable<V>] extends [never] ? unknown : NonNullable<V>) : unknown) : unknown
type Flat<T> = { [K in keyof T]: T[K] }

/** Name of a query resource: its path without the version prefix, for example 'customers/{cifNo}'. */
export type Resource = Strip<ReadPath>
export type DataOf<R extends Resource> = Json<ReadOf<R>>
export type ParamsOf<R extends Resource> = Flat<Part<ReadOf<R>, 'path'> & Part<ReadOf<R>, 'query'>>

export type Customer = Schemas['Customer']
export type CustomerDetail = Schemas['CustomerDetail']
export type Account = Schemas['Account']
export type AccountDetail = Schemas['AccountDetail']
export type Journal = Schemas['Journal']
export type JournalDetail = Schemas['JournalDetail']
export type JournalLine = Schemas['JournalLine']
export type JournalEvent = Schemas['JournalEvent']
export type Approval = Schemas['Approval']
export type ApprovalDetail = Schemas['ApprovalDetail']
export type ReconRun = Schemas['ReconRun']
export type Overview = Schemas['Overview']
export type CurrentUser = Schemas['CurrentUser']
export type BusinessDay = Schemas['BusinessDay']

export type ExecutionMode = 'SIMULATION' | 'REFERENCE' | 'NATIVE'
export type StaffChannel = 'TELLER' | '5250'
/** Every channel a command can name. Batch only posts, it never sends one. */
export type CommandChannel = Schemas['CommandChannel']
/** Channels of the service identity. Which operation may use which one stands in `serviceChannels` of the catalogue. */
export type ServiceChannel = Exclude<CommandChannel, StaffChannel>

export interface Page<T> {
  items: T[]
  page: number
  size: number
  total: number
}

/** Drops the open end of a contract type, so that reading a field the contract does not list is a type error. */
type Listed<T> = { [K in keyof T as string extends K ? never : K]: T[K] }

export interface CommandError {
  code: string
  symbol: string
  message: string
  field?: string | null
  detail?: string | null
}

export interface CommandResult {
  status: 'POSTED' | 'PENDING_APPROVAL' | 'COMPLETED' | 'REJECTED' | 'FAILED'
  operation: string
  requestKey: string | null
  reference?: string | null
  approvalId?: string | null
  businessDate: string | null
  executionMode: ExecutionMode
  replayed: boolean
  correlationId: string
  attempts?: number
  error?: CommandError | null
  /** Only the fields the contract lists. Anything else the simulation adds is not there on the server. */
  result?: Listed<Schemas['CommandDetail']> | null
}

export type Payload = Readonly<Record<string, unknown>>

/** TRANSFER_INTERNAL becomes TransferInternal, the name the contract gives its request schema. */
type Pascal<S extends string> = S extends `${infer Head}_${infer Tail}` ? `${Capitalize<Lowercase<Head>>}${Pascal<Tail>}` : Capitalize<Lowercase<S>>
export type Operation = Schemas['OperationCode']
export type PayloadOf<O extends Operation> = `${Pascal<O>}Request` extends keyof Schemas ? Schemas[`${Pascal<O>}Request`] : never
