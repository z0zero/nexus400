import type { Operation } from '@/data/contract'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { Identifier } from '../Identifier'
import { textOf } from './payload'
import styles from './Posting.module.css'
import { useWaiting } from './waiting'

interface AlreadyAskedProps {
  operation: Operation
  /** The field of the request that names the record, and the number of that record. */
  field: string
  number: string
}

/** Says that someone already asked for this. The bank would take a second request and refuse it on approval. */
export function AlreadyAsked({ operation, field, number }: AlreadyAskedProps) {
  const t = useT(posting)
  const waiting = useWaiting(operation, ({ payload }) => textOf(payload, field) === number)
  return (
    waiting && (
      <p className={styles.waits}>
        {t('asked')} <Identifier value={waiting.approvalId} to={`/approvals/${waiting.approvalId}`} />
      </p>
    )
  )
}
