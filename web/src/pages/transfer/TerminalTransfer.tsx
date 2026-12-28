import { Fragment } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { transfer } from '@/i18n/transfer.id'
import { useSession } from '@/data/session'
import { formatAccountNo } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import type { Message } from '@/lib/dock'
import { totalsOf, type EntryLine } from '@/ui/Entries'
import { tidyAmount } from '@/ui/MoneyInput'
import { AccountField } from '@/ui/terminal/AccountField'
import { Panel } from '@/ui/terminal/Panel'
import { Field, Output, Text } from '@/ui/terminal/parts'
import type { TransferField } from './rules'
import type { TransferControls } from './useTransfer'

export const TERMINAL_FORM = 'transfer-5250'
export const terminalId = (field: TransferField) => `tn-${field}`

/** Debit and credit columns as a subfile. Row 13 is its heading. */
export function TerminalEntries({ row, currency, lines }: { row: number; currency: string; lines: readonly EntryLine[] }) {
  const t = useT(transfer)
  const word = useT(common)
  const { debit, credit } = totalsOf(lines)
  return (
    <>
      <Text row={row} col={2} span={40} colour="wht">
        {t('entries.short')}
      </Text>
      <Text row={row} col={43} span={18} colour="wht" end>{`${word('debit')}, ${currency}`}</Text>
      <Text row={row} col={62} span={18} colour="wht" end>{`${word('credit')}, ${currency}`}</Text>
      {lines.map((line, index) => (
        <Fragment key={line.id}>
          <Text row={row + 1 + index} col={2} span={16}>
            {line.detail?.split(',')[0]}
          </Text>
          <Text row={row + 1 + index} col={19} span={24}>
            {line.name}
          </Text>
          <Text row={row + 1 + index} col={43} span={18} colour="trq" end>
            {line.drCr === 'D' ? formatMoney(line.amount, currency) : ''}
          </Text>
          <Text row={row + 1 + index} col={62} span={18} colour="trq" end>
            {line.drCr === 'C' ? formatMoney(line.amount, currency) : ''}
          </Text>
        </Fragment>
      ))}
      <Text row={row + 1 + lines.length} col={2} span={40} colour="wht">
        {word('total')}
      </Text>
      <Text row={row + 1 + lines.length} col={43} span={18} colour="wht" end>
        {formatMoney(debit, currency)}
      </Text>
      <Text row={row + 1 + lines.length} col={62} span={18} colour="wht" end>
        {formatMoney(credit, currency)}
      </Text>
    </>
  )
}

export function useSystemName(): string {
  const { user } = useSession()
  return user ? `${user.userId}/${user.branch}` : ''
}

export function TerminalTransfer({ desk, message, twinned }: { desk: TransferControls; message: Message; twinned: boolean }) {
  const t = useT(transfer)
  const system = useSystemName()
  const { draft, change, currency, readOnly, problems, reviewing, from, to, amount } = desk
  const activate = () => desk.view.era !== '5250' && desk.setEra('5250')
  const inhibited = desk.intent.locked

  if (reviewing && from && to && amount) {
    return (
      <Panel id={TERMINAL_FORM} code="NXTRF02" title={t('panel.review')} system={system} message={message} enter={t(desk.needsApproval ? 'submit' : 'post')} onEnter={() => void desk.post()} inhibited={inhibited} onActivate={activate}>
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
    <Panel id={TERMINAL_FORM} code="NXTRF01" title={t('panel.title')} system={system} message={message} enter={t('review')} onEnter={() => void desk.review()} inhibited={inhibited} onActivate={activate}>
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
