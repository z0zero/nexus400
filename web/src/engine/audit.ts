/** Append-only audit records and the chained daily seal. */
import { auditRow } from './queries/rows'
import { sha256 } from './sha256'
import type { AuditRecord, AuditSeal, EngineState } from './types'
import type { UnitOfWork } from './unit-of-work'
import { canonicalJson } from './validation'

export function appendAudit(state: EngineState, work: UnitOfWork, fields: Omit<AuditRecord, 'no'>): void {
  const no = state.sequences.audit + 1
  work.patch(state.sequences, { audit: no })
  work.append(state.audit, Object.freeze({ no, ...fields }))
}

/** Digest of the previous seal, then each record as canonical JSON of its V_AUDIT columns, joined by line feeds. */
export function sealDigest(previousDigest: string | null, records: readonly AuditRecord[]): string {
  return sha256([previousDigest ?? '', ...records.map((record) => canonicalJson(auditRow(record)))].join('\n'))
}

/**
 * Seals every record that no earlier seal covers. The end-of-day command itself and later batch
 * commands are written after the seal, so they belong to the next one and nothing stays unsealed.
 */
export function sealAudit(state: EngineState, work: UnitOfWork, sealedAt: string): number {
  const previous = state.seals.at(-1) ?? null
  const from = state.seals.reduce((last, seal) => Math.max(last, seal.lastAuditNo ?? 0), 0)
  const records = state.audit.filter((record) => record.no > from)
  const seal: AuditSeal = {
    businessDate: state.day.businessDate,
    recordCount: records.length,
    firstAuditNo: records[0]?.no ?? null,
    lastAuditNo: records.at(-1)?.no ?? null,
    previousDigest: previous?.digest ?? null,
    digest: sealDigest(previous?.digest ?? null, records),
    sealedAt,
  }
  work.append(state.seals, Object.freeze(seal))
  return records.length
}

export interface SealVerification {
  readonly businessDate: string
  readonly intact: boolean
  readonly expected: string
  readonly actual: string
}

/** Recomputes every seal. A changed, removed or inserted record breaks its own seal. */
export function verifySeals(state: EngineState): SealVerification[] {
  let previous: string | null = null
  return state.seals.map((seal) => {
    const records = seal.firstAuditNo === null || seal.lastAuditNo === null ? []
      : state.audit.filter((record) => record.no >= (seal.firstAuditNo ?? 0) && record.no <= (seal.lastAuditNo ?? 0))
    const actual = sealDigest(previous, records)
    const intact = actual === seal.digest && seal.previousDigest === previous && records.length === seal.recordCount
    previous = seal.digest
    return { businessDate: seal.businessDate, intact, expected: seal.digest, actual }
  })
}
