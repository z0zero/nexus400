import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useTaxRule } from '@/data/tax'
import { approvals } from '@/i18n/approvals.id'
import { useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { useNames } from '@/i18n/useNames'
import { closingLines, closingOf } from '@/pages/accounts/rules'
import { breakLines, placementLines } from '@/pages/deposits/rules'
import { Entries } from '@/ui/Entries'
import { Section } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'
import { usePreviewEntries, type PreviewLine } from '@/ui/usePreviewEntries'

type Payload = ApprovalDetail['payload']
const textOf = (payload: Payload, field: string): string => (typeof payload[field] === 'string' ? payload[field] : '')

function Preview({ currency, lines }: { currency: string; lines: readonly PreviewLine[] }) {
  const t = useT(approvals)
  const toEntries = usePreviewEntries()
  return (
    <Section title={t('effect')} note={t('effect.now')} flush>
      <Entries title={t('effect')} currency={currency} lines={toEntries(lines)} />
    </Section>
  )
}

function PlacementEffect({ payload }: { payload: Payload }) {
  const t = useT(deposits)
  const name = useNames()
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  return from ? <Preview currency="IDR" lines={placementLines(from, textOf(payload, 'amount'), { name: t('new.account'), detail: t('new.account.detail', { branch: name('branch', from.branch) }) })} /> : null
}

function BreakEffect({ payload }: { payload: Payload }) {
  const { data: deposit } = useRead('term-deposits/{accountNo}', { accountNo: textOf(payload, 'accountNo') })
  const { data: linked } = useAccount(deposit?.linkedAccountNo ?? '')
  return deposit?.status === 'ACTIVE' && linked ? <Preview currency="IDR" lines={breakLines({ deposit, linked }, deposit.accruedPosted)} /> : null
}

function ClosingEffect({ payload }: { payload: Payload }) {
  const { data: account } = useAccount(textOf(payload, 'accountNo'))
  const { data: payout } = useAccount(textOf(payload, 'payoutAccountNo'))
  const tax = useTaxRule()
  if (!account || account.status === 'CLOSED' || !tax) return null
  const lines = closingLines(account, payout, closingOf(account, tax))
  return lines.length > 0 ? <Preview currency={account.currency} lines={lines} /> : null
}

const EFFECTS = { TD_OPEN: PlacementEffect, TD_BREAK: BreakEffect, ACCOUNT_CLOSE: ClosingEffect }

/** Entries of an account or deposit request while it waits. They use the rules of the page that sent it. */
export function ProductEffect({ approval: { operation, payload, status } }: { approval: ApprovalDetail }) {
  const Known = status === 'PENDING' && operation in EFFECTS ? EFFECTS[operation as keyof typeof EFFECTS] : undefined
  return Known ? <Known payload={payload} /> : null
}
