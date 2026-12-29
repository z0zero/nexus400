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
  /** One sentence: whether it posts at once, who has to approve and why, or why the bank refuses it. */
  text: string
}

/** Why the bank refuses a financial command at the moment. Between end of day and the next start of day it takes none. */
export function useClosedDay(operation: Operation): string | undefined {
  const say = useText()
  const financial = operationOf(operation)?.financial === true
  const { data: day } = useRead('system/business-day', {}, { when: financial })
  return financial && day && day.state !== 'OPEN' ? say(errorText('BUSINESS_DAY_CLOSED')) : undefined
}

/**
 * What the catalogue says about approval of this command when the person on the screen sends it.
 * `amount` is the amount of the request, SPEC section 4. Some requests have none, and then no authority is compared.
 */
export function usePolicy(operation: Operation, amount?: Decimal, currency = 'IDR'): Policy {
  const t = useT(posting)
  const list = useRoleList()
  const { user } = useSession()
  const closed = useClosedDay(operation)
  const able = approversFor(operation, amount, currency)
  const roles = list(able)
  const authority = authorityOf(user?.role ?? '', currency)
  const over = amount !== undefined && compare(amount, authority) > 0
  const policy = ((): Policy => {
    const nobody = { needsApproval: true, blocked: true, text: t('approval.nobody') }
    switch (operationOf(operation)?.approval) {
      case 'ALWAYS':
        return able.length === 0 ? nobody : { needsApproval: true, text: t('approval.always', { roles }) }
      case 'OVER_AUTHORITY':
        if (over && able.length === 0) return nobody
        if (isZero(authority)) return { needsApproval: true, text: t('approval.noAuthority', { roles }) }
        return { needsApproval: over, text: t(over ? 'approval.over' : 'approval.within', { limit: formatMoneyWithSymbol(authority, currency), roles }) }
      default:
        return { needsApproval: false, text: t('approval.never') }
    }
  })()
  // The button keeps its word, because a closed day changes when the request can go and not what it needs.
  return closed ? { ...policy, blocked: true, text: `${closed} ${t('approval.closed')}` } : policy
}
