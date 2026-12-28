import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { contra, JournalEntries } from '@/pages/journal/lines'
import { isPaymentRequest, PaymentEffect } from '@/pages/payments/effects'
import { CashEffect, isCashRequest } from '@/pages/till/effects'
import { previewLines } from '@/pages/transfer/rules'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { Section } from '@/ui/Sheet'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'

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
  if (isCashRequest(operation)) return <CashEffect approval={approval} />
  if (isPaymentRequest(operation)) return <PaymentEffect approval={approval} />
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
