import { Fragment } from 'react'
import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import type { Message } from '@/lib/dock'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { formatDecimal, formatMoney, subtract } from '@/lib/money'
import { cx } from '@/ui/cx'
import { countedAmount, RUPIAH_NOTES } from '@/ui/DenominationCount'
import { tidyAmount } from '@/ui/MoneyInput'
import { AccountField } from '@/ui/terminal/AccountField'
import { useLinear } from '@/ui/terminal/linear'
import { Panel, place } from '@/ui/terminal/Panel'
import { Field, Output, Text } from '@/ui/terminal/parts'
import screen from '@/ui/terminal/Terminal.module.css'
import { TerminalEntries } from '@/ui/terminal/TerminalEntries'
import type { CashControls } from './useCash'
import styles from './Till.module.css'

export const TERMINAL_FORM = 'cash-5250'
export const terminalId = (field: string) => `cash-tn-${field}`
/** Record names of the display file: the entry record and its confirmation. */
export const RECORDS = { deposit: ['NXCSD01', 'NXCSD02'], withdrawal: ['NXCSW01', 'NXCSW02'] } as const

const FIRST_NOTE_ROW = 12
/** Two blocks of five notes on every second row: closer inputs would be hard to hit with a finger. */
const BLOCKS = [2, 42] as const
const PER_BLOCK = RUPIAH_NOTES.length / BLOCKS.length
/** Columns inside a block, counted from its left edge. */
const NOTE = { at: 0, span: 12 } as const
const PIECES = { at: 14, span: 7 } as const
const WORTH = { at: 22, span: 15 } as const

/** The count as two subfiles: one note per row, its pieces and their worth. */
function NoteRows({ desk, control }: { desk: CashControls; control: (field: string) => { id: string; readOnly: boolean; invalid: boolean; twin: boolean; onFocus: () => void } }) {
  const word = useT(common)
  const linear = useLinear()
  const { draft, change } = desk.work
  const row = (note: number, index: number) => {
    const field = `pieces-${note}`
    const { invalid, twin, ...input } = control(field)
    const at = FIRST_NOTE_ROW + 2 * (index % PER_BLOCK)
    const left = BLOCKS[Math.floor(index / PER_BLOCK)] ?? BLOCKS[0]
    return (
      <div key={note} className={styles.noteRow}>
        <label className={cx(screen.cell, screen.end)} style={place(at, left + NOTE.at, NOTE.span)} htmlFor={input.id}>
          {formatDecimal(String(note), 0)}
        </label>
        <div className={cx(screen.cell, screen.fieldWrap)} style={place(at, left + PIECES.at, PIECES.span)}>
          <input
            {...input}
            type="text"
            autoComplete="off"
            inputMode="numeric"
            className={cx(screen.input, screen.end, twin && screen.twin)}
            aria-invalid={invalid || undefined}
            data-row={at}
            data-col={left + PIECES.at}
            data-width={PIECES.span}
            data-end
            value={draft.pieces[note] ?? ''}
            onChange={(event) => change({ pieces: { ...draft.pieces, [note]: digitsOnly(event.target.value).slice(0, 7) } })}
          />
        </div>
        <span className={cx(screen.cell, screen.trq, screen.end)} style={place(at, left + WORTH.at, WORTH.span)}>
          {draft.pieces[note] ? formatMoney(countedAmount({ [note]: draft.pieces[note] }), 'IDR') : ''}
        </span>
      </div>
    )
  }
  return (
    <>
      {!linear &&
        BLOCKS.map((left) => (
          <Fragment key={left}>
            <Text row={FIRST_NOTE_ROW - 1} col={left + NOTE.at} span={NOTE.span} end colour="wht">
              {word('denomination.note')}
            </Text>
            <Text row={FIRST_NOTE_ROW - 1} col={left + PIECES.at} span={PIECES.span} end colour="wht">
              {word('denomination.count').split(' ')[0]}
            </Text>
            <Text row={FIRST_NOTE_ROW - 1} col={left + WORTH.at} span={WORTH.span} end colour="wht">
              {word('denomination.amount')}
            </Text>
          </Fragment>
        ))}
      {linear ? <div className={styles.noteList}>{RUPIAH_NOTES.map(row)}</div> : RUPIAH_NOTES.map(row)}
    </>
  )
}

export function TerminalCash({ desk, message, twinned }: { desk: CashControls; message: Message; twinned: boolean }) {
  const t = useT(posting)
  const say = useT(words)
  const word = useT(common)
  const { kind, work, open, account, amount, counted, lines, policy } = desk
  const { draft, change, errorOf, readOnly } = work
  const activate = () => desk.view.era !== '5250' && desk.setEra('5250')
  const inhibited = work.intent.locked
  const accountLabel = t(kind === 'deposit' ? 'to' : 'from')

  if (work.reviewing && account && amount) {
    return (
      <Panel id={TERMINAL_FORM} code={RECORDS[kind][1]} title={say(`${kind}.panel.review`)} message={message} enter={policy.needsApproval ? t('submit') : say(`${kind}.post`)} onEnter={() => void work.post()} inhibited={inhibited} onActivate={activate} confirms={desk.view.era === '5250'}>
        <Text row={4} colour="blu">
          {say(policy.needsApproval ? 'panel.confirmApproval' : 'panel.confirm')}
        </Text>
        <Output row={6} label={accountLabel}>{`${formatAccountNo(account.accountNo)}  ${account.customerName}`}</Output>
        <Output row={7} label={say(`${kind}.amount`)} width={18} end>
          {formatMoney(amount, 'IDR')}
        </Output>
        <Output row={8} label={word('denomination.counted')} width={18} end>
          {formatMoney(counted, 'IDR')}
        </Output>
        <Output row={9} label={t('receipt.description')}>
          {draft.narrative}
        </Output>
        <TerminalEntries row={12} currency="IDR" lines={lines} />
      </Panel>
    )
  }

  const control = (field: string) => ({
    id: terminalId(field),
    readOnly,
    invalid: errorOf(field) !== undefined,
    twin: twinned && desk.view.era === 'web' && desk.field === field,
    onFocus: () => {
      desk.setField(field)
      activate()
    },
  })
  return (
    <Panel id={TERMINAL_FORM} code={RECORDS[kind][0]} title={say(`${kind}.panel.title`)} message={message} enter={say(`${kind}.review`)} onEnter={() => void work.review()} inhibited={inhibited} onActivate={activate}>
      <Text row={3} colour="blu">
        {say('panel.instruction')}
      </Text>
      <Output row={4} label={say('cash.now')} width={18} end>
        {open ? formatMoney(open.expectedAmount, 'IDR') : ''}
      </Output>
      <AccountField {...control('account')} row={5} label={accountLabel} value={draft.account} onText={(value) => change({ account: value })} />
      <Output row={6} label={word('account.available', { amount: 'IDR' }).replace(/^./, (first) => first.toUpperCase())} indent={2} width={18} end>
        {account ? formatMoney(account.availableBalance, account.currency) : ''}
      </Output>
      <Field {...control('amount')} row={7} label={say(`${kind}.amount`)} width={18} numeric inputMode="decimal" value={draft.amount} onChange={(event) => change({ amount: event.target.value })} onBlur={() => change({ amount: tidyAmount(draft.amount, 'IDR') })} />
      <Field {...control('narrative')} row={9} label={t('receipt.description')} width={48} maxLength={140} value={draft.narrative} onChange={(event) => change({ narrative: event.target.value })} />
      <NoteRows desk={desk} control={control} />
      <Output row={21} label={word('denomination.counted')} colour="wht" width={27} end>
        {formatMoney(counted, 'IDR')}
      </Output>
      <Text row={21} col={61} span={20} end colour={amount && counted !== amount ? 'ylw' : 'trq'}>
        {amount ? `${word('difference')} ${formatMoney(subtract(counted, amount), 'IDR')}` : ''}
      </Text>
    </Panel>
  )
}
