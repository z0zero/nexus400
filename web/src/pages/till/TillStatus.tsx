import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { StatusWord } from '@/ui/StatusWord'
import type { Till } from './rules'

/** An open till is at work. The sign of an open exception would say that it waits for someone. */
export function TillStatus({ status }: Pick<Till, 'status'>) {
  const word = useT(common)
  return status === 'OPEN' ? <StatusWord code="ACTIVE" word={word('status.OPEN')} /> : <StatusWord code={status} />
}
