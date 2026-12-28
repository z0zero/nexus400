import { useEffect, useState } from 'react'
import { useBank } from '@/data/context'
import type { Journal } from '@/data/contract'
import { useRead, type ReadResult } from '@/data/query'
import { evidenceOf, type RiskFlag } from './evidence'

const LARGEST_PAGE = 200

/** The contract lists flags but has no address for a single one, so this reads page after page until it appears. */
export function useFlag(flagId: string): { query: ReadResult<unknown>; flag: RiskFlag | undefined } {
  const [page, setPage] = useState(0)
  const query = useRead('risk/flags', { page, size: LARGEST_PAGE })
  const flag = query.data?.items.find((item) => item.flagId === flagId)
  const more = query.data !== undefined && (page + 1) * LARGEST_PAGE < query.data.total
  if (!flag && more) setPage(page + 1)
  // Between two pages nothing is known yet, which must not read as a missing flag.
  return { query: !flag && more ? { ...query, data: undefined, fetching: true } : query, flag }
}

/** 'UNREAD' when the journals could not be fetched. The flag itself is still shown then. */
export function useEvidence(flag: RiskFlag): readonly Journal[] | 'UNREAD' | undefined {
  const { client } = useBank()
  const [evidence, setEvidence] = useState<readonly Journal[] | 'UNREAD'>()
  const { flagId } = flag
  useEffect(() => {
    let current = true
    evidenceOf(client, flag).then(
      (found) => current && setEvidence(found),
      () => current && setEvidence('UNREAD'),
    )
    return () => {
      current = false
    }
    // A flag never changes what raised it, only its status.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, flagId])
  return evidence
}
