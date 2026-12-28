import { approversFor, authorityOf, operationOf } from '@/data/catalog'
import type { Operation } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { posting } from '@/i18n/posting.id'
import { useRoleList } from '@/i18n/useRoleList'
import { compare, formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'

export interface Policy {
  needsApproval: boolean
  /** The bank would refuse it now, whoever sends it. */
  blocked?: boolean
  /** One sentence: whether it posts at once, or who has to approve and why. */
  text: string
}

/**
 * What the catalogue says about approval of this command when the person on the screen sends it.
 * `amount` is the amount of the request, SPEC section 4. Some requests have none, and then no authority is compared.
 */
export function usePolicy(operation: Operation, amount?: Decimal, currency = 'IDR'): Policy {
  const t = useT(posting)
  const list = useRoleList()
  const say = useText()
  const { user } = useSession()
  const { data: day } = useRead('system/business-day', {})
  const { approval: rule, financial } = operationOf(operation) ?? {}
  if (financial && day && day.state !== 'OPEN') return { needsApproval: false, blocked: true, text: `${say(errorText('BUSINESS_DAY_CLOSED'))} ${t('approval.closed')}` }
  const able = approversFor(operation, amount, currency)
  const roles = list(able)
  const nobody = { needsApproval: true, blocked: true, text: t('approval.nobody') }
  if (rule === 'ALWAYS') return able.length === 0 ? nobody : { needsApproval: true, text: t('approval.always', { roles }) }
  if (rule !== 'OVER_AUTHORITY') return { needsApproval: false, text: t('approval.never') }
  const authority = authorityOf(user?.role ?? '', currency)
  const over = amount !== undefined && compare(amount, authority) > 0
  if (over && able.length === 0) return nobody
  if (isZero(authority)) return { needsApproval: true, text: t('approval.noAuthority', { roles }) }
  return { needsApproval: over, text: t(over ? 'approval.over' : 'approval.within', { limit: formatMoneyWithSymbol(authority, currency), roles }) }
}
