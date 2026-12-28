import { useState } from 'react'
import type { Account } from '@/data/contract'
import { useIntent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { say } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { add, formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { ReasonField, useReason } from '@/pages/accounts/ReasonField'
import { useApprovers } from '@/pages/accounts/Services'
import { accounts } from '@/i18n/accounts.id'
import { Choice } from '@/ui/Choice'
import { CommandDialog } from '@/ui/CommandDialog'
import { Entries } from '@/ui/Entries'
import { Position } from '@/ui/Position'
import { usePreviewEntries } from '@/ui/usePreviewEntries'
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
  const intent = useIntent()
  const [instruction, setInstruction] = useState<Instruction>(deposit.instruction)
  const [unchanged, setUnchanged] = useState(false)
  const symbol = (value: Decimal) => formatMoneyWithSymbol(value, 'IDR')
  return (
    <CommandDialog
      title={t('instruction.title', { number: formatAccountNo(deposit.accountNo) })}
      operation="TD_INSTRUCTION"
      intent={intent}
      submit={t('instruction.change')}
      sending={t('sending')}
      intro={<p>{t('instruction.body', { date: formatDate(postsOn(deposit.maturityDate), language) })}</p>}
      note={t('instruction.after')}
      payload={() => {
        if (instruction !== deposit.instruction) return { accountNo: deposit.accountNo, instruction }
        setUnchanged(true)
        document.getElementById(`new-instruction-${instruction}`)?.focus()
        return undefined
      }}
      onClose={onClose}
      onDone={() => say({ text: t('instruction.changed', { instruction: t(`instruction.${instruction}`) }), tone: 'ok' })}
    >
      <Choice
        id="new-instruction"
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
  const reasons = useT(accounts)
  const language = useLanguage()
  const toEntries = usePreviewEntries()
  const approvers = useApprovers()
  const intent = useIntent()
  const reason = useReason('break-reason')
  const { principal, accruedPosted } = deposit
  return (
    <CommandDialog
      title={t('break.title', { number: formatAccountNo(deposit.accountNo) })}
      operation="TD_BREAK"
      intent={intent}
      size="wide"
      submit={reasons('sendForApproval')}
      sending={t('sending')}
      intro={<p>{t('break.body', { number: formatAccountNo(linked.accountNo) })}</p>}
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
          <Entries title={t('break.entries')} currency="IDR" lines={toEntries(breakLines({ deposit, linked }, accruedPosted))} />
        </>
      }
      note={t('break.note', { roles: approvers('TD_BREAK') })}
      waits
      payload={() => {
        const why = reason.read()
        return why ? { accountNo: deposit.accountNo, reason: why } : undefined
      }}
      onClose={onClose}
    >
      <ReasonField id="break-reason" reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}
