import { daysBetween } from '@/engine/calendar'
import { useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'

/** Distance of a maturity date from the business date, in words. */
export function useWhen(businessDate: string): (maturityDate: string) => string {
  const t = useT(deposits)
  return (maturityDate) => {
    const days = daysBetween(businessDate, maturityDate)
    return days > 0 ? t('days.left', { days }) : t('days.today')
  }
}
