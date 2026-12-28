import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { till as words } from '@/i18n/till.id'
import { digitsOnly } from '@/lib/format'
import { formatMoney, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { countedAmount } from '@/ui/DenominationCount'
import { tidyAmount } from '@/ui/MoneyInput'
import { rupiah } from '@/ui/posting/checks'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useEntries } from '@/ui/posting/useEntries'
import { useWork } from '@/ui/posting/useWork'
import { useAccount } from '@/ui/useAccountOptions'
import { cashDesk, keepNotes, tillView, useSessions, type Era } from './desk'
import { depositLines, withdrawalLines } from './postings'
import { checkCash, EMPTY_CASH, fewestNotes, isCounted, type CashKind } from './rules'

const OPERATION = { deposit: 'CASH_DEPOSIT', withdrawal: 'CASH_WITHDRAWAL' } as const

export type CashControls = ReturnType<typeof useCash>

/** Everything both interfaces share: one draft, one count, one set of checks, one request key. */
export function useCash(kind: CashKind) {
  const t = useT(words)
  const toEntries = useEntries()
  const { user } = useSession()
  const sessions = useSessions()
  const open = sessions.data?.items.find(({ status }) => status === 'OPEN')
  const stores = tillView()
  const view = useStore(stores.view)
  const field = useStore(stores.field)
  const work = useWork({
    desk: cashDesk(kind, user?.userId ?? ''),
    empty: EMPTY_CASH,
    operation: OPERATION[kind],
    channel: view.era === '5250' ? '5250' : 'TELLER',
    tidy: (draft) => ({ ...draft, amount: tidyAmount(draft.amount, 'IDR') }),
    payload: (draft) => ({ accountNo: digitsOnly(draft.account), amount: rupiah(draft.amount) ?? '0.00', ...(draft.narrative.trim() ? { narrative: draft.narrative.trim() } : {}) }),
    async check(draft, client) {
      const accountNo = digitsOnly(draft.account)
      const [account, tills] = await Promise.all([accountNo.length === 12 ? readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined, readFresh(client, 'tills', { user: user?.userId, size: 100 })])
      return checkCash(kind, draft, account, tills?.items.find(({ status }) => status === 'OPEN'))
    },
    onPosted: ({ reference }, { pieces }) => {
      if (!reference) return
      keepNotes({ reference, pieces })
      navigate(`/till/receipt/${reference}`)
    },
  })
  const { draft } = work
  const { data: account } = useAccount(draft.account)
  const amount = rupiah(draft.amount)
  const counted: Decimal = countedAmount(draft.pieces)
  const policy = usePolicy(OPERATION[kind], amount)
  const branch = open?.branch ?? user?.branch ?? ''
  const lines = account && amount && account.currency === 'IDR' ? toEntries((kind === 'deposit' ? depositLines : withdrawalLines)(branch, account, amount)) : []

  /** A deposit is what was counted, a withdrawal is counted out from the amount. */
  const help = kind === 'withdrawal' || !isCounted(draft.pieces) ? { label: t('count.suggest'), run: () => amount && work.change({ pieces: fewestNotes(amount) }) } : { label: t('count.use'), run: () => work.change({ amount: formatMoney(counted, 'IDR') }) }
  return {
    kind,
    work,
    sessions,
    open,
    account,
    amount,
    counted,
    lines,
    policy,
    help,
    view,
    field,
    setField: (next: string | undefined) => stores.field.set(next),
    setEra: (era: Era) => stores.view.set((current) => ({ ...current, era })),
    setCompare: (compare: boolean) => stores.view.set((current) => ({ ...current, compare })),
  }
}
