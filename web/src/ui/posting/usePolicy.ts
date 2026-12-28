import { approverRolesOf, authorityOf, operationOf } from '@/data/catalog'
import type { Operation } from '@/data/contract'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { useRoleList } from '@/i18n/useRoleList'
import { compare, formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'

export interface Policy {
  needsApproval: boolean
  /** One sentence: whether it posts at once, or who has to approve and why. */
  text: string
}

/** What the catalogue says about approval of this command when the person on the screen sends it. */
export function usePolicy(operation: Operation, amount?: Decimal, currency = 'IDR'): Policy {
  const t = useT(posting)
  const list = useRoleList()
  const { user } = useSession()
  const rule = operationOf(operation)?.approval
  const roles = list(approverRolesOf(operation))
  if (rule === 'ALWAYS') return { needsApproval: true, text: t('approval.always', { roles }) }
  if (rule !== 'OVER_AUTHORITY') return { needsApproval: false, text: t('approval.never') }
  const authority = authorityOf(user?.role ?? '', currency)
  if (isZero(authority)) return { needsApproval: true, text: t('approval.noAuthority', { roles }) }
  const over = amount !== undefined && compare(amount, authority) > 0
  return { needsApproval: over, text: t(over ? 'approval.over' : 'approval.within', { limit: formatMoneyWithSymbol(authority, currency), roles }) }
}
