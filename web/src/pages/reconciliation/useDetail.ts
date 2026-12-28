import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { reconciliation } from '@/i18n/reconciliation.id'
import { useNames } from '@/i18n/useNames'
import { formatMoney } from '@/lib/money'
import { readDetail } from './rules'

/** Who started a run. The daily batch is no person. */
export function useStarter(): (userId: string) => string {
  const name = useNames()
  const { users } = useSession()
  return (userId) => (userId === 'BATCH' ? name('channel', 'BATCH') : (users.find((user) => user.userId === userId)?.name ?? userId))
}

/** The detail of an exception or a failed check in the language of the reader. An unknown sentence stays as the bank wrote it. */
export function useDetail(): (text: string) => string {
  const t = useT(reconciliation)
  const name = useNames()
  const { users } = useSession()
  return (text) => {
    const detail = readDetail(text)
    if (!detail) return text
    if (detail.kind === 'silent') return t('detail.silent', { rail: detail.rail, order: detail.order })
    if (detail.kind !== 'differs') return t(`detail.${detail.kind}`, { name: users.find(({ userId }) => userId === detail.userId)?.name ?? detail.userId })
    const { branch, gl, currency, amount } = detail
    return t('detail.differs', { where: [branch && name('branch', branch), gl && `GL ${gl}`, currency].filter(Boolean).join(', '), amount: formatMoney(amount, currency) })
  }
}
