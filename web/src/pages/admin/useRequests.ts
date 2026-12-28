import { useEffect, useState } from 'react'
import type { ApprovalDetail } from '@/data/contract'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'

const LARGEST_PAGE = 200
const SHOWN = 10

export interface ParameterRequest extends ApprovalDetail {
  key: string
  value: string
}

/**
 * The latest requests to change a parameter, newest first. The list of approvals carries no payload, so each is read.
 * Empty for a role without approval:read, which sees only its own requests and never makes this one.
 */
export function useRequests(): readonly ParameterRequest[] {
  const { client } = useBank()
  const { can } = useSession()
  const { data } = useRead('approvals', { size: LARGEST_PAGE }, { when: can('approval:read') })
  const [requests, setRequests] = useState<readonly ParameterRequest[]>([])
  useEffect(() => {
    let current = true
    const wanted = (data?.items ?? []).filter(({ operation }) => operation === 'PARAMETER_UPDATE').slice(0, SHOWN)
    Promise.all(wanted.map(({ approvalId }) => client.read('approvals/{approvalId}', { approvalId }))).then(
      (details) => current && setRequests(details.map((detail) => ({ ...detail, key: String(detail.payload.key), value: String(detail.payload.value) }))),
      () => undefined, // the values stand on their own, and the list of approvals reports its failure itself
    )
    return () => {
      current = false
    }
  }, [client, data])
  return requests
}
