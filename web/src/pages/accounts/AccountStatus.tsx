import type { Account } from '@/data/contract'
import { useNames } from '@/i18n/useNames'
import { StatusWord } from '@/ui/StatusWord'

/** Status of an account, or the restriction in force. A restricted account is still active, but that is not what the reader must know first. */
export function AccountStatus({ account: { status, restriction } }: { account: Pick<Account, 'status' | 'restriction'> }) {
  const name = useNames()
  return restriction === 'NONE' || status !== 'ACTIVE' ? <StatusWord code={status} /> : <StatusWord code="REJECTED" word={name('restriction', restriction)} />
}
