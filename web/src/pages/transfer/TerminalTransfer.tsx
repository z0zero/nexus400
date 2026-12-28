import { useT } from '@/i18n/core'
import { transfer } from '@/i18n/transfer.id'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import type { Message } from '@/lib/dock'
import { tidyAmount } from '@/ui/MoneyInput'
import { AccountField } from '@/ui/terminal/AccountField'
import { Panel } from '@/ui/terminal/Panel'
import { Field, Output, Text } from '@/ui/terminal/parts'
import { TerminalEntries } from '@/ui/terminal/TerminalEntries'
import type { TransferField } from './rules'
import type { TransferControls } from './useTransfer'

export const TERMINAL_FORM = 'transfer-5250'
export const terminalId = (field: TransferField) => `tn-${field}`

export function TerminalTransfer({ desk, message, twinned }: { desk: TransferControls; message: Message; twinned: boolean }) {
  const t = useT(transfer)
  const { draft, change, currency, readOnly, problems, reviewing, from, to, amount } = desk
  const activate = () => desk.view.era !== '5250' && desk.setEra('5250')
  const inhibited = desk.intent.locked

  if (reviewing && from && to && amount) {
    return (
      <Panel id={TERMINAL_FORM} code="NXTRF02" title={t('panel.review')} message={message} enter={t(desk.needsApproval ? 'submit' : 'post')} onEnter={() => void desk.post()} inhibited={inhibited} onActivate={activate} confirms={desk.view.era === '5250'}>
        <Text row={4} colour="blu">
          {t(desk.needsApproval ? 'panel.confirmApproval' : 'panel.confirm')}
        </Text>
        <Output row={6} label={t('from')}>{`${formatAccountNo(from.accountNo)}  ${from.customerName}`}</Output>
        <Output row={7} label={t('to')}>{`${formatAccountNo(to.accountNo)}  ${to.customerName}`}</Output>
        <Output row={8} label={t('amount', { currency })} width={18} end>
          {formatMoney(amount, currency)}
        </Output>
        <Output row={9} label={t('fee')} width={18} end>
          {formatMoney(desk.fee, currency)}
        </Output>
        <Output row={10} label={t('narrative')}>
          {draft.narrative}
        </Output>
        <TerminalEntries row={13} currency={currency} lines={desk.lines} />
      </Panel>
    )
  }

  const control = (field: TransferField) => ({
    id: terminalId(field),
    readOnly,
    invalid: problems.some((problem) => problem.field === field),
    twin: twinned && desk.view.era === 'web' && desk.field === field,
    onFocus: () => {
      desk.setField(field)
      activate()
    },
  })
  return (
    <Panel id={TERMINAL_FORM} code="NXTRF01" title={t('panel.title')} message={message} enter={t('review')} onEnter={() => void desk.review()} inhibited={inhibited} onActivate={activate}>
      <Text row={4} colour="blu">
        {t('panel.instruction')}
      </Text>
      <AccountField {...control('from')} row={6} label={t('from')} value={draft.from} except={draft.to} onText={(value) => change({ from: value })} />
      <Output row={7} label={t('available')} indent={2} width={18} end>
        {from ? formatMoney(from.availableBalance, from.currency) : ''}
      </Output>
      <AccountField {...control('to')} row={9} label={t('to')} value={draft.to} except={draft.from} onText={(value) => change({ to: value })} />
      <Output row={10} label={t('available')} indent={2} width={18} end>
        {to ? formatMoney(to.availableBalance, to.currency) : ''}
      </Output>
      <Field {...control('amount')} row={12} label={t('amount', { currency })} width={18} numeric inputMode="decimal" value={draft.amount} onChange={(event) => change({ amount: event.target.value })} onBlur={() => change({ amount: tidyAmount(draft.amount, currency) })} />
      <Field {...control('narrative')} row={14} label={t('narrative')} width={48} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
    </Panel>
  )
}
