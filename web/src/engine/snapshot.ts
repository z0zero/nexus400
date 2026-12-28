/**
 * Room for a stored snapshot. Browsers allow about 5 MB per origin and some count two bytes per
 * character, so the engine plans with 2.5 million characters and warns at four fifths of that.
 */
export const SNAPSHOT_LIMIT = 2_500_000
const WARNING_SHARE = 0.8

export interface SnapshotUsage {
  readonly characters: number
  readonly limit: number
  readonly nearlyFull: boolean
}

/** How much of the storage a snapshot takes. Costs nothing, because the caller already has the text. */
export function snapshotUsage(snapshot: string): SnapshotUsage {
  return { characters: snapshot.length, limit: SNAPSHOT_LIMIT, nearlyFull: snapshot.length >= SNAPSHOT_LIMIT * WARNING_SHARE }
}
