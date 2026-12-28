import { approverRolesOf, authorityOf, operationOf } from '@/data/catalog'
import type { Operation } from '@/data/contract'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { compare, formatMoneyWithSymbol, type Decimal } from '@/lib/money'

export interface Policy {
  needsApproval: boolean
  /** One sentence: whether it posts at once, or who has to approve and why. */
  text: string
}

/** 'head teller, branch manager or back office', in the language of the page. */
export function useRoleList(): (roles: readonly string[]) => string {
  const t = useT(posting)
  const name = useNames()
  return (roles) => {
    const words = roles.map((role) => name('role', role)).map((word) => word.charAt(0).toLowerCase() + word.slice(1))
    const last = words.at(-1) ?? ''
    return words.length < 2 ? last : t('list.or', { list: words.slice(0, -1).join(', '), last })
  }
}

/** What the catalogue says about approval of this command when the person on the screen sends it. */
export function usePolicy(operation: Operation, amount: Decimal | undefined): Policy {
  const t = useT(posting)
  const list = useRoleList()
  const { user } = useSession()
  const rule = operationOf(operation)?.approval
  const roles = list(approverRolesOf(operation))
  const authority = authorityOf(user?.role ?? '', 'IDR')
  const limit = formatMoneyWithSymbol(authority, 'IDR')
  if (rule === 'ALWAYS') return { needsApproval: true, text: t('approval.always', { roles }) }
  if (rule === 'OVER_AUTHORITY') {
    const over = amount !== undefined && compare(amount, authority) > 0
    return { needsApproval: over, text: t(over ? 'approval.over' : 'approval.within', { limit, roles }) }
  }
  return { needsApproval: false, text: t('approval.never') }
}
