import { useRead } from '@/data/query'
import { coveredBy, type AuditRecord } from './seal'

/** Business date of the seal that covers a record, or undefined while it waits for the next one. */
export function useSealOf(): (record: AuditRecord) => string | undefined {
  const { data } = useRead('audit/seals', { size: 200 })
  return (record) => data?.items.find((seal) => coveredBy(seal, [record]).length === 1)?.businessDate
}
