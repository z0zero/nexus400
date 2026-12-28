import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { DealEffect, RateEffect } from '@/pages/fx/effects'
import { contra, JournalEntries } from '@/pages/journal/lines'
import { JournalEffect } from '@/pages/ledger/effects'
import { CollectionEffect, OriginationEffect } from '@/pages/loans/effects'
import { previewLines } from '@/pages/transfer/rules'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { Section } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'

const textOf = (payload: ApprovalDetail['payload'], field: string): string => (typeof payload[field] === 'string' ? payload[field] : '')

function ReversalEffect({ reference }: { reference: string }) {
  const t = useT(approvals)
  const { data } = useRead('journals/{reference}', { reference })
  return (
    <Section title={t('effect')} note={t('effect.of', { reference })} flush>
      {data && <JournalEntries title={t('effect')} lines={contra(data.lines)} />}
    </Section>
  )
}

function TransferEffect({ payload }: { payload: ApprovalDetail['payload'] }) {
  const t = useT(approvals)
  const name = useNames()
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  const { data: to } = useAccount(textOf(payload, 'toAccountNo'))
  const lines = previewLines(from, to, textOf(payload, 'amount')).map(({ account, branch, gl, drCr, amount }) => ({
    id: `${gl}-${branch}-${drCr}`,
    name: account?.customerName ?? name('gl', gl),
    detail: account ? formatAccountNo(account.accountNo) : `GL ${gl}, ${name('branch', branch)}`,
    drCr,
    amount,
  }))
  return (
    <Section title={t('effect')} flush>
      <Entries title={t('effect')} currency={from?.currency ?? 'IDR'} lines={lines} />
    </Section>
  )
}

/** What approving would post. An operation without a preview shows its request, field by field. */
export function Effect({ approval }: { approval: ApprovalDetail }) {
  const t = useT(approvals)
  const { operation, payload } = approval
  if (operation === 'REVERSAL') return <ReversalEffect reference={textOf(payload, 'reference')} />
  if (operation === 'TRANSFER_INTERNAL') return <TransferEffect payload={payload} />
  if (operation === 'LOAN_ORIGINATE') return <OriginationEffect payload={payload} />
  if (operation === 'LOAN_REPAY' || operation === 'LOAN_PAYOFF') return <CollectionEffect operation={operation} payload={payload} />
  if (operation === 'FX_DEAL') return <DealEffect payload={payload} />
  if (operation === 'GL_JOURNAL') return <JournalEffect payload={payload} />
  if (operation === 'FX_RATE_SET') return <RateEffect payload={payload} />
  return (
    <Section title={t('details')}>
      <Facts
        layout="pairs"
        items={Object.entries(payload).map(([field, value]) => ({
          label: field,
          value: typeof value === 'string' ? (/amount/i.test(field) && /^\d+\.\d{2}$/.test(value) ? formatMoney(value, approval.currency ?? 'IDR') : formatAccountNo(value)) : JSON.stringify(value),
        }))}
      />
    </Section>
  )
}
