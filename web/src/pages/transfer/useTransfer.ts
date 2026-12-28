import { feeOf } from '@/data/catalog'
import type { CommandResult } from '@/data/contract'
import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { digitsOnly } from '@/lib/format'
import { navigate } from '@/lib/router'
import { tidyAmount } from '@/ui/MoneyInput'
import { amountOf } from '@/ui/posting/checks'
import { useEras } from '@/ui/posting/eras'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { useAccount } from '@/ui/useAccountOptions'
import { transferDesk, transferEras } from './desk'
import { checkTransfer, transferLines } from './rules'

export type TransferControls = ReturnType<typeof useTransfer>

/** Where to go with an answer. The page opens the receipt or the request, the 5250 session shows its next panel. */
interface Destinations {
  onPosted?: (result: CommandResult) => void
  onPending?: (approvalId: string) => void
}

/** Everything both interfaces share: one draft, one set of checks, one request key. */
export function useTransfer({ onPosted = ({ reference }) => navigate(`/receipt/${reference ?? ''}`), onPending }: Destinations = {}) {
  const { user } = useSession()
  const eras = useEras('transfer', transferEras)
  const work = useWork({
    desk: transferDesk(user?.userId ?? ''),
    operation: 'TRANSFER_INTERNAL',
    channel: eras.channel,
    tidy: (draft) => ({ ...draft, amount: tidyAmount(draft.amount, currency) }),
    payload: (draft) => ({ fromAccountNo: digitsOnly(draft.from), toAccountNo: digitsOnly(draft.to), amount: amountOf(draft.amount, currency) ?? '0.00', ...(draft.narrative.trim() ? { narrative: draft.narrative.trim() } : {}) }),
    async check(draft, client) {
      const read = async (entry: string) => {
        const accountNo = digitsOnly(entry)
        return accountNo.length === 12 ? readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined
      }
      const [debit, credit] = await Promise.all([read(draft.from), read(draft.to)])
      return checkTransfer(draft, debit, credit)
    },
    onPosted,
    onPending,
  })
  const { draft } = work
  const { data: from } = useAccount(draft.from)
  const { data: to } = useAccount(draft.to)
  const currency = from?.currency ?? to?.currency ?? 'IDR'
  const amount = amountOf(draft.amount, currency)
  return {
    work,
    eras,
    from,
    to,
    currency,
    amount,
    fee: feeOf('TRANSFER_INTERNAL', currency),
    lines: transferLines(from, to, amount),
    policy: usePolicy('TRANSFER_INTERNAL', amount, currency),
    tidy: () => work.change({ amount: tidyAmount(draft.amount, currency) }),
  }
}
