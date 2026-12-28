import { approverRolesOf, authorityOf, operationOf } from '@/data/catalog'
import type { Operation } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { useRoleList } from '@/i18n/useRoleList'
import { compare, formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'

export interface Policy {
  needsApproval: boolean
  /** The bank refuses this until the next business day is open. */
  closed?: boolean
  /** One sentence: whether it posts at once, who has to approve and why, or that the day is closed. */
  text: string
}

/** Why the bank refuses a financial command at the moment. Between end of day and the next start of day it takes none. */
export function useClosedDay(operation: Operation): string | undefined {
  const t = useT(posting)
  const financial = operationOf(operation)?.financial === true
  const { data: day } = useRead('system/business-day', {}, { when: financial })
  return financial && day && day.state !== 'OPEN' ? t('day.closed') : undefined
}

/** What the catalogue says about approval of this command when the person on the screen sends it. */
export function usePolicy(operation: Operation, amount?: Decimal, currency = 'IDR'): Policy {
  const t = useT(posting)
  const list = useRoleList()
  const { user } = useSession()
  const closed = useClosedDay(operation)
  const rule = operationOf(operation)?.approval
  const roles = list(approverRolesOf(operation))
  const policy = (needsApproval: boolean, text: string): Policy => ({ needsApproval, closed: closed !== undefined, text: closed ?? text })
  if (rule === 'ALWAYS') return policy(true, t('approval.always', { roles }))
  if (rule !== 'OVER_AUTHORITY') return policy(false, t('approval.never'))
  const authority = authorityOf(user?.role ?? '', currency)
  if (isZero(authority)) return policy(true, t('approval.noAuthority', { roles }))
  const over = amount !== undefined && compare(amount, authority) > 0
  return policy(over, t(over ? 'approval.over' : 'approval.within', { limit: formatMoneyWithSymbol(authority, currency), roles }))
}
