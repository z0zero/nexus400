import type { AuditRecord } from '@/pages/audit/seal'

/** The commands of one user on one channel, seen as one job. */
export interface Job {
  userId: string
  channel: string
  commands: number
  refused: number
  usedMs: number
  last: AuditRecord
}

export const isRefused = ({ outcome }: AuditRecord): boolean => outcome === 'REJECTED' || outcome === 'FAILED'

/** Records come newest first, so the first one of a job is its latest command. */
export function jobsOf(records: readonly AuditRecord[]): readonly Job[] {
  const jobs = new Map<string, Job>()
  for (const record of records) {
    const key = `${record.userId} ${record.channel}`
    const job = jobs.get(key) ?? { userId: record.userId, channel: record.channel, commands: 0, refused: 0, usedMs: 0, last: record }
    jobs.set(key, { ...job, commands: job.commands + 1, refused: job.refused + Number(isRefused(record)), usedMs: job.usedMs + record.executionMs })
  }
  return [...jobs.values()]
}
