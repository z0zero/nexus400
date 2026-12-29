import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { formatDate } from '@/lib/format'
import { StatusWord } from '@/ui/StatusWord'
import type { Loan } from './rules'

/** An instalment is late from the day after its due date. On the day itself the batch has yet to collect it. */
export function LoanState({ loan: { status, dueCount, oldestDueDate }, businessDate }: { loan: Pick<Loan, 'status' | 'dueCount' | 'oldestDueDate'>; businessDate: string }) {
  const t = useT(loans)
  const language = useLanguage()
  if (status === 'PAID_OFF') return <StatusWord code="CLOSED" word={t('state.paidOff')} />
  if (!oldestDueDate) return <StatusWord code="ACTIVE" word={t('state.current')} />
  if (oldestDueDate >= businessDate) return <StatusWord code="OPEN" word={t('state.today')} />
  return <StatusWord code="FAIL" word={t('state.overdue', { count: dueCount, date: formatDate(oldestDueDate, language) })} />
}
