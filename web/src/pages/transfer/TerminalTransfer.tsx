import type { ReactNode } from 'react'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { transfer } from '@/i18n/transfer.id'
import type { Message } from '@/lib/dock'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { controlsOf, formOf } from '@/ui/posting/eras'
import { useEntries } from '@/ui/posting/PreviewEntries'
import { AccountField } from '@/ui/terminal/AccountField'
import { Panel } from '@/ui/terminal/Panel'
import { Field, Output, Text } from '@/ui/terminal/parts'
import { TerminalEntries } from '@/ui/terminal/TerminalEntries'
import type { TransferControls } from './useTransfer'

interface TerminalTransferProps {
  desk: TransferControls
  message: Message
  twinned: boolean
  /** Second line of the screen, where a session names itself and the business date. */
  line?: ReactNode
}

export function TerminalTransfer({ desk, message, twinned, line }: TerminalTransferProps) {
  const t = useT(transfer)
  const p = useT(posting)
  const toEntries = useEntries()
  const { work, eras, currency, from, to, amount, policy } = desk
  const { draft, change } = work
  const active = eras.era === '5250'
  const panel = { id: formOf(eras, '5250'), message, inhibited: work.intent.locked, onActivate: () => !active && eras.setEra('5250') }

  if (work.reviewing && from && to && amount) {
    return (
      <Panel {...panel} code="NXTRF02" title={t('panel.review')} enter={policy.needsApproval ? p('submit') : t('post')} onEnter={() => void work.post()} confirms={active}>
        {line}
        <Text row={4} colour="blu">
          {p(policy.needsApproval ? 'panel.confirmApproval' : 'panel.confirm')}
        </Text>
        <Output row={6} label={p('from')}>{`${formatAccountNo(from.accountNo)}  ${from.customerName}`}</Output>
        <Output row={7} label={p('to')}>{`${formatAccountNo(to.accountNo)}  ${to.customerName}`}</Output>
        <Output row={8} label={t('amount', { currency })} width={18} end>
          {formatMoney(amount, currency)}
        </Output>
        <Output row={9} label={p('fee')} width={18} end>
          {formatMoney(desk.fee, currency)}
        </Output>
        <Output row={10} label={p('receipt.description')}>
          {draft.narrative}
        </Output>
        <TerminalEntries row={13} currency={currency} lines={toEntries(desk.lines)} />
      </Panel>
    )
  }

  const control = controlsOf(eras, '5250', work, twinned)
  return (
    <Panel {...panel} code="NXTRF01" title={t('panel.title')} enter={t('review')} onEnter={() => void work.review()}>
      {line}
      <Text row={4} colour="blu">
        {t('panel.instruction')}
      </Text>
      <AccountField {...control('from')} row={6} label={p('from')} value={draft.from} except={draft.to} onText={(value) => change({ from: value })} />
      <Output row={7} label={t('available')} indent={2} width={18} end>
        {from ? formatMoney(from.availableBalance, from.currency) : ''}
      </Output>
      <AccountField {...control('to')} row={9} label={p('to')} value={draft.to} except={draft.from} onText={(value) => change({ to: value })} />
      <Output row={10} label={t('available')} indent={2} width={18} end>
        {to ? formatMoney(to.availableBalance, to.currency) : ''}
      </Output>
      <Field {...control('amount')} row={12} label={t('amount', { currency })} width={18} numeric inputMode="decimal" value={draft.amount} onChange={(event) => change({ amount: event.target.value })} onBlur={desk.tidy} />
      <Field {...control('narrative')} row={14} label={p('receipt.description')} width={48} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
    </Panel>
  )
}
