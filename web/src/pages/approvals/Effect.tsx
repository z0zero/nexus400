import type { ReactNode } from 'react'
import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useT } from '@/i18n/core'
import en from '@/i18n/approvals.en'
import { approvals } from '@/i18n/approvals.id'
import { deposits } from '@/i18n/deposits.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { ParameterEffect } from '@/pages/admin/ParameterEffect'
import { isInstruction } from '@/pages/deposits/rules'
import { DealEffect, RateEffect } from '@/pages/fx/effects'
import { contra, JournalEntries } from '@/pages/journal/lines'
import { JournalEffect } from '@/pages/ledger/effects'
import { CollectionEffect, OriginationEffect } from '@/pages/loans/effects'
import { isPaymentRequest, PaymentEffect } from '@/pages/payments/effects'
import { CashEffect, isCashRequest } from '@/pages/till/effects'
import { previewLines } from '@/pages/transfer/rules'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Section } from '@/ui/Sheet'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'
import { ProductEffect } from './ProductEffects'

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

const isField = (field: string): field is Field => Object.hasOwn(en, `field.${field}`)
type Field = Extract<keyof typeof en, `field.${string}`> extends `field.${infer Name}` ? Name : never

/** The request in the words of the desk. The reason is already printed above it. */
function Request({ approval: { payload, currency } }: { approval: ApprovalDetail }) {
  const t = useT(approvals)
  const deposit = useT(deposits)
  const name = useNames()
  const shown = (field: string, value: unknown): ReactNode => {
    if (typeof value !== 'string') return JSON.stringify(value)
    if (field === 'restriction') return name('restriction', value)
    if (field === 'productCode') return name('product', value)
    if (field === 'instruction' && isInstruction(value)) return deposit(`instruction.${value}`)
    if (/amount|principal/i.test(field) && /^\d+\.\d{2}$/.test(value)) return formatMoney(value, currency ?? 'IDR')
    return /^\d{12}$/.test(value) ? <Identifier value={value} to={`/accounts/${value}`} /> : value
  }
  return (
    <Section title={t('change')}>
      <Facts
        layout="pairs"
        items={Object.entries(payload).map(([field, value]) => value !== null && field !== 'reason' && { label: isField(field) ? t(`field.${field}`) : field, value: shown(field, value) })}
      />
    </Section>
  )
}

/** What approving would post. An operation without a preview shows its request, field by field. */
export function Effect({ approval }: { approval: ApprovalDetail }) {
  const { operation, payload } = approval
  if (operation === 'REVERSAL') return <ReversalEffect reference={textOf(payload, 'reference')} />
  if (operation === 'TRANSFER_INTERNAL') return <TransferEffect payload={payload} />
  if (isCashRequest(operation)) return <CashEffect approval={approval} />
  if (isPaymentRequest(operation)) return <PaymentEffect approval={approval} />
  if (operation === 'LOAN_ORIGINATE') return <OriginationEffect payload={payload} />
  if (operation === 'LOAN_REPAY' || operation === 'LOAN_PAYOFF') return <CollectionEffect operation={operation} payload={payload} />
  if (operation === 'FX_DEAL') return <DealEffect payload={payload} />
  if (operation === 'GL_JOURNAL') return <JournalEffect payload={payload} />
  if (operation === 'PARAMETER_UPDATE') return <ParameterEffect approval={approval} />
  if (operation === 'FX_RATE_SET') return <RateEffect payload={payload} />
  return (
    <>
      <Request approval={approval} />
      <ProductEffect approval={approval} />
    </>
  )
}
