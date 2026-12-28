import type { ApprovalDetail } from '@/data/contract'

/** A field of a stored request. The contract types it as unknown, because its shape depends on the operation. */
export const textOf = (payload: ApprovalDetail['payload'], field: string): string => (typeof payload[field] === 'string' ? payload[field] : '')
