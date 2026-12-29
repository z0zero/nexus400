import { useRead } from '@/data/query'
import { useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { FieldRow, Select, TextInput } from '@/ui/Field'
import { AmountEcho, MoneyInput } from '@/ui/MoneyInput'
import { accountProblem, amountOf } from '@/ui/posting/checks'
import type { Work } from '@/ui/posting/useWork'
import { useAccount } from '@/ui/useAccountOptions'
import { RailChoice } from './RailChoice'
import { BANK_RAILS, canReceive, FIELDS, type Parties, type PaymentDraft, type PaymentField, type PaymentOperation } from './rules'
import { useVirtualAccount, VirtualAccountInput } from './VirtualAccountInput'

const MAX_TEXT = 140
const MAX_IDENTIFIER = 64

/** The accounts behind what is typed, for the preview. */
export function useParties(operation: PaymentOperation, draft: PaymentDraft): Parties {
  const fields = FIELDS[operation]
  const virtual = useVirtualAccount(fields.includes('virtual') ? draft.virtual : '')
  const { data: from } = useAccount(fields.includes('from') ? draft.from : '')
  const { data: to } = useAccount(operation === 'TRANSFER_INTERNAL' || operation === 'INCOMING_CREDIT' ? draft.to : (virtual?.accountNo ?? ''))
  return { ...(from && { from }), ...(to && { to }), ...(virtual && { virtual }) }
}

/** Says at the field whether incoming money will reach the account or wait in suspense. */
function ReceiverEcho({ text, parties }: { text: string; parties: Parties }) {
  const t = useT(words)
  const say = useText()
  if (!text.trim()) return t('to.incoming.hint')
  if (canReceive(parties.to)) return <AccountEcho text={text} />
  const reason = parties.to ? accountProblem(text, parties.to, 'CREDIT') : errorText('ACCOUNT_NOT_FOUND')
  return `${reason ? say(reason) : ''} ${t('to.suspense')}`.trim()
}

interface PaymentFieldsProps {
  id: string
  operation: PaymentOperation
  work: Work<PaymentDraft>
  parties: Parties
}

/** The fields of one kind of payment in the order in which a customer or a network names them. */
export function PaymentFields({ id, operation, work, parties }: PaymentFieldsProps) {
  const t = useT(words)
  const p = useT(posting)
  const { draft, change, errorOf, readOnly } = work
  const incoming = operation === 'INCOMING_CREDIT'
  const billers = useRead('payments/billers', { size: 200 }, { when: operation === 'BILL_PAYMENT' }).data?.items ?? []
  const merchants = useRead('payments/merchants', { size: 200 }, { when: operation === 'QRIS_PAYMENT' }).data?.items ?? []
  const row = (field: PaymentField) => ({ id: `${id}-${field}`, error: errorOf(field) })
  const control = (field: PaymentField) => ({ id: `${id}-${field}`, invalid: errorOf(field) !== undefined, readOnly })
  const text = (field: 'bank' | 'name' | 'reference' | 'terminal' | 'narrative', label: string, options: { hint?: string; max?: number; mono?: boolean; optional?: boolean } = {}) => (
    <FieldRow key={field} {...row(field)} label={label} hint={options.hint} optional={options.optional}>
      <TextInput {...control(field)} hinted={options.hint !== undefined} mono={options.mono} maxLength={options.max ?? MAX_TEXT} value={draft[field]} onChange={(event) => change({ [field]: event.target.value })} />
    </FieldRow>
  )
  const list = (field: 'biller' | 'merchant' | 'rail', label: string, options: readonly { value: string; label: string }[]) => (
    <FieldRow key={field} {...row(field)} label={label}>
      <Select id={`${id}-${field}`} invalid={errorOf(field) !== undefined} disabled={readOnly} value={draft[field]} onChange={(event) => change({ [field]: event.target.value })}>
        <option value="">{t('choose')}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FieldRow>
  )
  const show: Record<PaymentField, () => React.ReactNode> = {
    from: () => (
      <FieldRow key="from" {...row('from')} label={p('from')} hint={<AccountEcho text={draft.from} />}>
        <AccountCombobox {...control('from')} hinted label={p('from')} value={draft.from} onChange={(from) => change({ from })} />
      </FieldRow>
    ),
    to: () =>
      operation === 'TRANSFER_INTERNAL' ? (
        <FieldRow key="to" {...row('to')} label={p('to')} hint={<AccountEcho text={draft.to} />}>
          <AccountCombobox {...control('to')} hinted label={p('to')} value={draft.to} except={draft.from} onChange={(to) => change({ to })} />
        </FieldRow>
      ) : (
        <FieldRow key="to" {...row('to')} label={t(incoming ? 'to.incoming' : 'to.other')} hint={incoming ? <ReceiverEcho text={draft.to} parties={parties} /> : t('to.other.hint')}>
          <TextInput {...control('to')} hinted mono maxLength={MAX_IDENTIFIER} value={draft.to} onChange={(event) => change({ to: event.target.value })} />
        </FieldRow>
      ),
    amount: () => (
      <FieldRow key="amount" {...row('amount')} label={`${p('amount')}, IDR`} hint={errorOf('amount') ? undefined : <AmountEcho text={draft.amount} currency="IDR" />}>
        <MoneyInput {...control('amount')} hinted={!errorOf('amount')} currency="IDR" value={draft.amount} onChange={(amount) => change({ amount })} />
      </FieldRow>
    ),
    virtual: () => (
      <FieldRow key="virtual" {...row('virtual')} label={t('virtual')} hint={parties.virtual ? `${parties.virtual.name}, ${parties.virtual.customerName}` : t('virtual.hint')}>
        <VirtualAccountInput {...control('virtual')} hinted label={t('virtual')} value={draft.virtual} onChange={(virtual) => change({ virtual })} />
      </FieldRow>
    ),
    biller: () => list('biller', t('biller'), billers.map(({ billerCode, name }) => ({ value: billerCode, label: name }))),
    merchant: () => list('merchant', t('merchant'), merchants.map(({ merchantId, name, city }) => ({ value: merchantId, label: `${name}, ${city}` }))),
    rail: () =>
      operation === 'EXTERNAL_TRANSFER' ? (
        <RailChoice key="rail" id={`${id}-rail`} amount={amountOf(draft.amount)} value={draft.rail} error={errorOf('rail')} readOnly={readOnly} onChange={(rail) => change({ rail })} />
      ) : (
        list('rail', t('rail.single'), BANK_RAILS.map(({ rail, name }) => ({ value: rail, label: name })))
      ),
    bank: () => text('bank', t(incoming ? 'bank.sender' : 'bank'), { hint: t('bank.hint') }),
    name: () => text('name', t(incoming ? 'name.sender' : 'name')),
    reference: () => text('reference', t('reference'), { max: MAX_IDENTIFIER, mono: true, hint: t('reference.hint') }),
    terminal: () => text('terminal', t('terminal'), { max: MAX_IDENTIFIER, mono: true, hint: t('terminal.hint') }),
    narrative: () => text('narrative', p('receipt.description'), { optional: true }),
  }
  return FIELDS[operation].map((field) => show[field]())
}
