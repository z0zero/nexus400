import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { formatAccountNo } from '@/lib/format'
import { compare, formatMoneyWithSymbol, subtract, type Decimal } from '@/lib/money'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'
import { closingLines, depositLines, openingLines, withdrawalLines } from './postings'
import { CASH_REQUESTS } from './rules'

const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

export const isCashRequest = (operation: string): boolean => CASH_REQUESTS.includes(operation)

function OpeningEffect({ approval }: { approval: ApprovalDetail }) {
  const say = useT(words)
  const { users } = useSession()
  const amount = textOf(approval.payload, 'amount')
  return <EffectSection facts={[{ label: say('effect.till'), value: users.find(({ userId }) => userId === approval.maker)?.name ?? approval.maker }, { label: say('open.amount'), value: rp(amount) }]} lines={openingLines(approval.originBranch, amount)} />
}

/** The till can move while the request waits, so the difference is worked out from the till as it is now. */
function ClosingEffect({ approval }: { approval: ApprovalDetail }) {
  const say = useT(words)
  const word = useT(common)
  const { users } = useSession()
  const owner = textOf(approval.payload, 'tellerId') || approval.maker
  const counted = textOf(approval.payload, 'countedAmount')
  const till = useRead('tills', { user: owner, size: 100 }).data?.items.find(({ status }) => status === 'OPEN')
  const nameOf = (id: string) => users.find(({ userId }) => userId === id)?.name ?? id
  const difference = till && subtract(counted, till.expectedAmount)
  const moved = difference !== undefined && approval.amount !== null && compare(difference.replace('-', ''), approval.amount) !== 0
  return (
    <EffectSection
      facts={[
        { label: say('effect.till'), value: nameOf(owner) },
        { label: say('effect.counted'), value: nameOf(approval.maker) },
        till && { label: say('expected.short'), value: rp(till.expectedAmount) },
        { label: say('counted'), value: rp(counted) },
        difference !== undefined && { label: word('difference'), value: <strong>{rp(difference)}</strong> },
        moved && { label: say('effect.moved'), value: say('effect.movedText', { amount: rp(approval.amount ?? '0.00') }) },
      ]}
      lines={till ? closingLines(till.branch, counted, till.expectedAmount) : []}
    />
  )
}

function CounterEffect({ approval }: { approval: ApprovalDetail }) {
  const t = useT(posting)
  const say = useT(words)
  const { payload, operation, originBranch, maker } = approval
  const kind = operation === 'CASH_DEPOSIT' ? 'deposit' : 'withdrawal'
  const amount = textOf(payload, 'amount')
  const { data: account } = useAccount(textOf(payload, 'accountNo'))
  const till = useRead('tills', { user: maker, size: 100 }).data?.items.find(({ status }) => status === 'OPEN')
  const narrative = textOf(payload, 'narrative')
  return (
    <EffectSection
      facts={[
        { label: t('account'), value: `${account?.customerName ?? ''} ${formatAccountNo(textOf(payload, 'accountNo'))}`.trim() },
        { label: say(`${kind}.amount`).replace(', IDR', ''), value: rp(amount) },
        till && { label: say('effect.till'), value: `${till.userName}, ${rp(till.expectedAmount)}` },
        narrative !== '' && { label: t('receipt.description'), value: narrative },
      ]}
      lines={account ? (kind === 'deposit' ? depositLines : withdrawalLines)(originBranch, account, amount) : []}
    />
  )
}

/** Entries of a waiting till or cash request, for the person who decides it. */
export function CashEffect({ approval }: { approval: ApprovalDetail }) {
  if (approval.operation === 'TILL_OPEN') return <OpeningEffect approval={approval} />
  return approval.operation === 'TILL_CLOSE' ? <ClosingEffect approval={approval} /> : <CounterEffect approval={approval} />
}
