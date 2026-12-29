import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { transfer } from '@/i18n/transfer.id'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { FieldRow, FormGrid, TextInput } from '@/ui/Field'
import { AmountEcho, MoneyInput } from '@/ui/MoneyInput'
import { PolicyNote } from '@/ui/posting/EffectBlock'
import { WebSide } from '@/ui/posting/EraPage'
import { controlsOf } from '@/ui/posting/eras'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import type { TransferControls } from './useTransfer'

export function WebTransfer({ desk: { work, eras, currency, lines, policy }, twinned }: { desk: TransferControls; twinned: boolean }) {
  const t = useT(transfer)
  const p = useT(posting)
  const { draft, change, errorOf } = work
  const control = controlsOf(eras, 'web', work, twinned)
  const [from, to, amount, narrative] = [control('from'), control('to'), control('amount'), control('narrative')]
  return (
    <WebSide
      work={work}
      eras={eras}
      effect={
        <>
          <PreviewEntries title={p('entries')} currency={currency} lines={lines} waiting={p('entries.waiting')} />
          {(lines.length > 0 || policy.blocked) && <PolicyNote policy={policy} />}
        </>
      }
    >
      <FormGrid>
        <FieldRow id={from.id} label={p('from')} error={errorOf('from')} hint={<AccountEcho text={draft.from} />}>
          <AccountCombobox {...from} hinted label={p('from')} value={draft.from} except={draft.to} onChange={(next) => change({ from: next })} />
        </FieldRow>
        <FieldRow id={to.id} label={p('to')} error={errorOf('to')} hint={<AccountEcho text={draft.to} />}>
          <AccountCombobox {...to} hinted label={p('to')} value={draft.to} except={draft.from} onChange={(next) => change({ to: next })} />
        </FieldRow>
        <FieldRow id={amount.id} label={t('amount', { currency })} error={errorOf('amount')} hint={errorOf('amount') ? undefined : <AmountEcho text={draft.amount} currency={currency} />}>
          <MoneyInput {...amount} hinted={!errorOf('amount')} currency={currency} value={draft.amount} onChange={(next) => change({ amount: next })} />
        </FieldRow>
        <FieldRow id={narrative.id} label={p('receipt.description')} optional>
          <TextInput {...narrative} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
        </FieldRow>
      </FormGrid>
    </WebSide>
  )
}
