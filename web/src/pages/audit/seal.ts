import type { BankClient } from '@/data/client'
import type { Schemas } from '@/data/contract'

export type AuditRecord = Schemas['AuditRecord']
export type AuditSeal = Schemas['AuditSeal']

/** Column of the audit view behind each field, as section 8 of the contract seals it. */
const COLUMN: Readonly<Record<keyof AuditRecord, string>> = {
  auditNo: 'audit_no',
  occurredAt: 'occurred_at',
  businessDate: 'business_date',
  userId: 'user_id',
  role: 'role_code',
  branch: 'branch_code',
  channel: 'channel',
  operation: 'operation',
  requestKey: 'request_key',
  outcome: 'outcome',
  errorCode: 'error_code',
  reference: 'reference',
  approvalId: 'approval_id',
  correlationId: 'correlation_id',
  payloadDigest: 'payload_digest',
  executionMs: 'execution_ms',
  replayed: 'replayed',
}

/** One line of the sealed text: compact JSON, keys sorted, empty columns left out. */
export function sealedLine(record: AuditRecord): string {
  const columns = (Object.keys(COLUMN) as (keyof AuditRecord)[])
    .map((field) => [COLUMN[field], field === 'replayed' ? (record.replayed ? 'Y' : 'N') : record[field]] as const)
    .filter(([, value]) => value !== null && value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1))
  return JSON.stringify(Object.fromEntries(columns))
}

/** The part of a sealed line that a change touches. */
export const sealedPart = (record: AuditRecord, change: Exclude<Change, 'removed'>): string => (change === 'user' ? `"user_id":${JSON.stringify(record.userId)}` : `"outcome":${JSON.stringify(record.outcome)}`)

/** Digest made by the browser itself, so the check does not depend on the engine that wrote the seal. */
export async function digestOf(previousDigest: string | null, records: readonly AuditRecord[]): Promise<string> {
  const text = [previousDigest ?? '', ...records.map(sealedLine)].join('\n')
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export const coveredBy = (seal: AuditSeal, records: readonly AuditRecord[]): readonly AuditRecord[] =>
  seal.firstAuditNo === null || seal.lastAuditNo === null ? [] : records.filter(({ auditNo }) => auditNo >= seal.firstAuditNo! && auditNo <= seal.lastAuditNo!)

export interface SealCheck {
  seal: AuditSeal
  /** The records give the digest that was stored. */
  own: boolean
  /** The seal starts from the digest of the seal before it. */
  link: boolean
  recomputed: string
}

export const isIntact = ({ own, link }: SealCheck): boolean => own && link

/** Seals and records in ascending order. A changed, missing or added record breaks the seal that covers it. */
export async function verifyChain(seals: readonly AuditSeal[], records: readonly AuditRecord[]): Promise<readonly SealCheck[]> {
  return Promise.all(
    seals.map(async (seal, index) => {
      const covered = coveredBy(seal, records)
      const recomputed = await digestOf(seal.previousDigest, covered)
      return { seal, recomputed, own: recomputed === seal.digest && covered.length === seal.recordCount, link: seal.previousDigest === (seals[index - 1]?.digest ?? null) }
    }),
  )
}

export type Change = 'user' | 'outcome' | 'removed'
/** How far someone goes to hide the change: only the record, also its seal, or every seal from there on. */
export type Rewrite = 'NONE' | 'ONE' | 'ALL'

function changed(record: AuditRecord, change: Change): AuditRecord {
  if (change === 'user') return { ...record, userId: record.userId === 'TELLER02' ? 'TELLER01' : 'TELLER02' }
  return { ...record, outcome: record.outcome === 'REJECTED' ? 'POSTED' : 'REJECTED' }
}

export interface Altered {
  seals: readonly AuditSeal[]
  records: readonly AuditRecord[]
  before: AuditRecord
  /** Missing when the record was removed. */
  after: AuditRecord | undefined
}

/** Changes copies only. The records of the bank are append-only and stay as they are. */
export async function alterCopy(seals: readonly AuditSeal[], records: readonly AuditRecord[], auditNo: number, change: Change, rewrite: Rewrite): Promise<Altered> {
  const before = records.find((record) => record.auditNo === auditNo)
  if (!before) throw new RangeError(`Record ${auditNo} is not covered by a seal`)
  const after = change === 'removed' ? undefined : changed(before, change)
  const altered = records.flatMap((record) => (record === before ? (after ? [after] : []) : [record]))
  const start = seals.findIndex((seal) => coveredBy(seal, [before]).length === 1)
  const rewritten = [...seals]
  const end = rewrite === 'NONE' ? start : rewrite === 'ONE' ? start + 1 : seals.length
  for (let index = start; index < end; index += 1) {
    const seal = rewritten[index]!
    const previousDigest = index === start ? seal.previousDigest : rewritten[index - 1]!.digest
    const covered = coveredBy(seal, altered)
    rewritten[index] = { ...seal, previousDigest, recordCount: covered.length, digest: await digestOf(previousDigest, covered) }
  }
  return { seals: rewritten, records: altered, before, after }
}

const PAGE = 200

/** Everything the seals cover, oldest first. New records arrive at the front, so a page can repeat one. */
export async function readSealed(client: BankClient): Promise<{ seals: readonly AuditSeal[]; records: readonly AuditRecord[] }> {
  const all = async <Row>(read: (page: number) => Promise<{ items: readonly Row[]; total: number }>) => {
    const rows: Row[] = []
    for (let page = 0; ; page += 1) {
      const { items, total } = await read(page)
      rows.push(...items)
      if (items.length === 0 || (page + 1) * PAGE >= total) return rows
    }
  }
  const seals = (await all((page) => client.read('audit/seals', { page, size: PAGE }))).reverse()
  const last = Math.max(0, ...seals.map(({ lastAuditNo }) => lastAuditNo ?? 0))
  const byNumber = new Map((await all((page) => client.read('audit', { page, size: PAGE }))).map((record) => [record.auditNo, record]))
  return { seals, records: [...byNumber.values()].filter(({ auditNo }) => auditNo <= last).sort((left, right) => left.auditNo - right.auditNo) }
}
