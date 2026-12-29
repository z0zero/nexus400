import { authorityOf, scopeOf } from '@/data/catalog'
import type { ActingUser } from '@/data/client'
import type { ApprovalDetail } from '@/data/contract'
import { compare } from '@/lib/money'

export type Obstacle = 'SELF' | 'TILL' | 'ORDER' | 'ROLE' | 'BRANCH' | 'AUTHORITY'

/**
 * Why this user cannot decide the request, or undefined when they can. The engine applies the same rules again.
 * `orderMaker` is the person who sent the payment order that the request resolves.
 */
export function obstacleFor(user: ActingUser, approval: ApprovalDetail, orderMaker?: string): Obstacle | undefined {
  if (user.userId === approval.maker) return 'SELF'
  // The owner of a till cannot decide its closing, even when a supervisor asked for it.
  if (approval.operation === 'TILL_CLOSE' && user.userId === approval.payload.tellerId) return 'TILL'
  if (approval.operation === 'ORDER_RESOLVE' && user.userId === orderMaker) return 'ORDER'
  if (!(approval.approverRoles as readonly string[]).includes(user.role)) return 'ROLE'
  if (scopeOf(user.role) !== 'BANK' && user.branch !== approval.originBranch) return 'BRANCH'
  if (approval.amount !== null && approval.currency !== null && compare(authorityOf(user.role, approval.currency), approval.amount) < 0) return 'AUTHORITY'
  return undefined
}

/** Demo users who could decide, one per role. */
export function decidersOf(users: readonly ActingUser[], approval: ApprovalDetail, orderMaker?: string): readonly ActingUser[] {
  const able = users.filter((user) => obstacleFor(user, approval, orderMaker) === undefined)
  return able.filter((user, index) => able.findIndex(({ role }) => role === user.role) === index)
}
