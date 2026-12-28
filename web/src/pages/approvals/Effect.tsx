import type { ReactNode } from 'react'
import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import en from '@/i18n/approvals.en'
import { approvals } from '@/i18n/approvals.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { ParameterEffect } from '@/pages/admin/ParameterEffect'
import { FxEffect, isFxRequest } from '@/pages/fx/effects'
import { contra, JournalEntries } from '@/pages/journal/lines'
import { JournalEffect } from '@/pages/ledger/effects'
import { isLoanRequest, LoanEffect } from '@/pages/loans/effects'
import { isPaymentRequest, PaymentEffect } from '@/pages/payments/effects'
import { CashEffect, isCashRequest } from '@/pages/till/effects'
import { transferLines } from '@/pages/transfer/rules'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { Section } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'
import { ProductEffect } from './ProductEffects'

function ReversalEffect({ approval: { payload } }: { approval: ApprovalDetail }) {
  const t = useT(approvals)
  const reference = textOf(payload, 'reference')
  const readable = useSession().can('journal:read')
  const { data } = useRead('journals/{reference}', { reference }, { when: readable })
  return (
    <EffectSection note={t('effect.of', { reference })}>
      {data && <JournalEntries title={t('effect')} lines={contra(data.lines)} />}
      {!readable && <p>{t('effect.closed')}</p>}
    </EffectSection>
  )
}

function TransferEffect({ approval: { payload } }: { approval: ApprovalDetail }) {
  const p = useT(posting)
  const [fromNo, toNo, amount, narrative] = [textOf(payload, 'fromAccountNo'), textOf(payload, 'toAccountNo'), textOf(payload, 'amount'), textOf(payload, 'narrative')]
  const { data: from } = useAccount(fromNo)
  const { data: to } = useAccount(toNo)
  return (
    <EffectSection
      facts={[
        { label: p('from'), value: `${from?.customerName ?? ''} ${formatAccountNo(fromNo)}`.trim() },
        { label: p('to'), value: `${to?.customerName ?? ''} ${formatAccountNo(toNo)}`.trim() },
        { label: p('amount'), value: formatMoneyWithSymbol(amount, from?.currency ?? 'IDR') },
        narrative !== '' && { label: p('receipt.description'), value: narrative },
      ]}
      lines={transferLines(from, to, amount)}
    />
  )
}

type Field = Extract<keyof typeof en, `field.${string}`> extends `field.${infer Name}` ? Name : never
const isField = (field: string): field is Field => Object.hasOwn(en, `field.${field}`)

/** A request about one account or hold, in the words of the desk. The reason is already printed above it. */
function Request({ approval: { payload } }: { approval: ApprovalDetail }) {
  const t = useT(approvals)
  const name = useNames()
  const shown = (field: string, value: string | number): ReactNode => {
    if (field === 'restriction') return name('restriction', String(value))
    return /^\d{12}$/.test(String(value)) ? <Identifier value={String(value)} to={`/accounts/${value}`} /> : String(value)
  }
  return (
    <Section title={t('change')}>
      <Facts
        layout="pairs"
        items={Object.entries(payload).map(([field, value]) => (typeof value === 'string' || typeof value === 'number') && field !== 'reason' && { label: isField(field) ? t(`field.${field}`) : field, value: shown(field, value) })}
      />
    </Section>
  )
}

/** What approving would post or change. */
export function Effect({ approval }: { approval: ApprovalDetail }) {
  const { operation } = approval
  if (operation === 'REVERSAL') return <ReversalEffect approval={approval} />
  if (operation === 'TRANSFER_INTERNAL') return <TransferEffect approval={approval} />
  if (operation === 'GL_JOURNAL') return <JournalEffect approval={approval} />
  if (operation === 'PARAMETER_UPDATE') return <ParameterEffect approval={approval} />
  if (isCashRequest(operation)) return <CashEffect approval={approval} />
  if (isPaymentRequest(operation)) return <PaymentEffect approval={approval} />
  if (isLoanRequest(operation)) return <LoanEffect approval={approval} />
  if (isFxRequest(operation)) return <FxEffect approval={approval} />
  if (operation === 'TD_OPEN' || operation === 'TD_BREAK' || operation === 'ACCOUNT_CLOSE') return <ProductEffect approval={approval} />
  return <Request approval={approval} />
}
