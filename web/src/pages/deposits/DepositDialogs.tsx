import { useState } from 'react'
import type { Account } from '@/data/contract'
import { useRecordIntent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { posting } from '@/i18n/posting.id'
import { say } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { add, formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { Choice } from '@/ui/Choice'
import { Position } from '@/ui/Position'
import { AlreadyAsked } from '@/ui/posting/AlreadyAsked'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { ReasonField, useReason } from '@/ui/posting/ReasonField'
import { wholeNumbers } from '@/ui/wholeNumbers'
import { breakLines, INSTRUCTIONS, outcomeOf, postsOn, type DepositDetail, type Instruction, type Yield } from './rules'

interface DepositDialogProps {
  deposit: DepositDetail
  projection: Yield
  onClose: () => void
}

/** The answers carry their amounts, so the customer can decide with the figures in front. */
export function InstructionDialog({ deposit, projection, onClose }: DepositDialogProps) {
  const t = useT(deposits)
  const language = useLanguage()
  const intent = useRecordIntent('TD_INSTRUCTION', deposit.accountNo)
  const id = 'instruction'
  const [instruction, setInstruction] = useState<Instruction>(deposit.instruction)
  const [unchanged, setUnchanged] = useState(false)
  const symbol = (value: Decimal) => formatMoneyWithSymbol(value, 'IDR')
  return (
    <CommandDialog
      title={t('instruction.title', { number: formatAccountNo(deposit.accountNo) })}
      operation="TD_INSTRUCTION"
      intent={intent}
      submit={t('instruction.change')}
      intro={<p>{t('instruction.body', { date: formatDate(postsOn(deposit.maturityDate), language) })}</p>}
      payload={() => {
        if (instruction !== deposit.instruction) return { accountNo: deposit.accountNo, instruction }
        setUnchanged(true)
        document.getElementById(id)?.focus()
        return undefined
      }}
      onClose={onClose}
      onPosted={(_, sent) => say({ text: t('instruction.changed', { instruction: t(`instruction.${sent.instruction}`) }), tone: 'ok' })}
    >
      <Choice
        id={id}
        label={t('new.instruction')}
        readOnly={intent.locked}
        value={instruction}
        error={unchanged ? t('instruction.same') : undefined}
        onChange={(next) => {
          setInstruction(next)
          setUnchanged(false)
        }}
        options={INSTRUCTIONS.map((option) => {
          const { paid, next } = outcomeOf(deposit, option, projection)
          return { value: option, label: t(`instruction.${option}`), detail: t(`instruction.${option}.with`, { paid: symbol(paid), principal: symbol(next?.principal ?? '0.00') }) }
        })}
      />
    </CommandDialog>
  )
}

/** What waiting would pay, what breaking gives up and what is left, before anything is asked for. */
export function BreakDialog({ deposit, projection, linked, onClose }: DepositDialogProps & { linked: Account }) {
  const t = useT(deposits)
  const p = useT(posting)
  const language = useLanguage()
  const intent = useRecordIntent('TD_BREAK', deposit.accountNo)
  const id = 'break-reason'
  const reason = useReason(id)
  const { principal, accruedPosted } = deposit
  return (
    <CommandDialog
      title={t('break.title', { number: formatAccountNo(deposit.accountNo) })}
      operation="TD_BREAK"
      intent={intent}
      size="wide"
      submit={t('break')}
      intro={
        <>
          <p>{wholeNumbers(t('break.body', { number: formatAccountNo(linked.accountNo) }))}</p>
          <AlreadyAsked operation="TD_BREAK" field="accountNo" number={deposit.accountNo} />
        </>
      }
      effect={
        <>
          <Position
            currency="IDR"
            terms={[
              { label: t('break.later', { date: formatDate(postsOn(deposit.maturityDate), language) }), value: add(principal, projection.net) },
              { label: t('break.lost'), value: projection.net, sign: '\u2212' },
            ]}
            total={{ label: t('break.now'), value: principal }}
          />
          <PreviewEntries title={p('entries')} lines={breakLines({ deposit, linked }, accruedPosted)} />
        </>
      }
      note={t('break.note')}
      payload={() => {
        const why = reason.read()
        return why ? { accountNo: deposit.accountNo, reason: why } : undefined
      }}
      onClose={onClose}
    >
      <ReasonField id={id} reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}
