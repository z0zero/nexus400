import { useState } from 'react'
import type { AccountDetail } from '@/data/contract'
import { approverRolesOf } from '@/data/catalog'
import { useRead } from '@/data/query'
import { useIntent } from '@/data/useIntent'
import { accounts } from '@/i18n/accounts.id'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { say } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { compare, formatMoneyWithSymbol, parseAmount, subtract } from '@/lib/money'
import { Choice } from '@/ui/Choice'
import { CommandDialog } from '@/ui/CommandDialog'
import { Facts } from '@/ui/Facts'
import { FieldRow, TextInput } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { Position } from '@/ui/Position'
import { StatusWord } from '@/ui/StatusWord'
import type { Hold, VirtualAccount } from './obligations'
import { ReasonField, useReason } from './ReasonField'
import { creditObstacle, debitObstacle, idleCount, type Restriction } from './rules'

interface ServiceProps {
  account: AccountDetail
  onClose: () => void
}

/** Who decides, for the last line of a dialog that sends a request instead of a change. */
export function useApprovers(): (operation: string) => string {
  const name = useNames()
  return (operation) => approverRolesOf(operation).map((role) => name('role', role)).join(', ')
}

const RESTRICTIONS = ['NONE', 'DEBIT', 'CREDIT', 'ALL'] as const satisfies readonly Restriction[]

export function RestrictDialog({ account, onClose }: ServiceProps) {
  const t = useT(accounts)
  const name = useNames()
  const approvers = useApprovers()
  const intent = useIntent()
  const id = 'restrict-reason'
  const reason = useReason(id)
  const [restriction, setRestriction] = useState<Restriction>(account.restriction === 'NONE' ? 'DEBIT' : 'NONE')
  const after = { ...account, restriction }
  const word = (blocked: unknown) => <StatusWord code={blocked ? 'REJECTED' : 'ACTIVE'} word={t(`allowed.word.${blocked ? 'BLOCKED' : 'ALLOWED'}`)} />
  return (
    <CommandDialog
      title={t('restrict.title', { number: formatAccountNo(account.accountNo) })}
      operation="ACCOUNT_RESTRICT"
      intent={intent}
      submit={t('sendForApproval')}
      sending={t('sending')}
      intro={<p>{t('restrict.body', { now: name('restriction', account.restriction) })}</p>}
      payload={() => {
        const text = reason.read()
        return text ? { accountNo: account.accountNo, restriction, reason: text } : undefined
      }}
      effect={
        <Facts
          items={[
            { label: t('restrict.after.debits'), value: word(debitObstacle(after)) },
            { label: t('restrict.after.credits'), value: word(creditObstacle(after)) },
          ]}
        />
      }
      note={t('approval.note', { roles: approvers('ACCOUNT_RESTRICT') })}
      waits
      onClose={onClose}
    >
      <Choice
        id="restriction"
        label={t('restrict.choose')}
        value={restriction}
        readOnly={intent.locked}
        onChange={setRestriction}
        options={RESTRICTIONS.filter((value) => value !== account.restriction).map((value) => ({ value, label: name('restriction', value), detail: t(`restrict.${value}`) }))}
      />
      <ReasonField id={id} reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}

export function ReactivateDialog({ account, businessDate, onClose }: ServiceProps & { businessDate: string }) {
  const t = useT(accounts)
  const word = useT(common)
  const language = useLanguage()
  const approvers = useApprovers()
  const intent = useIntent()
  const id = 'reactivate-reason'
  const reason = useReason(id)
  const { data } = useRead('params/{set}', { set: 'parameters' })
  const threshold = data?.set === 'parameters' ? data.parameters.find(({ key }) => key === 'risk.reactivated.idr')?.value : undefined
  const count = idleCount({ ...account, status: 'ACTIVE', lastCustomerTxnOn: businessDate }, businessDate)
  return (
    <CommandDialog
      title={t('reactivate.title', { number: formatAccountNo(account.accountNo) })}
      operation="ACCOUNT_REACTIVATE"
      intent={intent}
      submit={t('sendForApproval')}
      sending={t('sending')}
      intro={
        <>
          <p>{t('reactivate.body')}</p>
          {threshold && account.currency === 'IDR' && <p>{t('reactivate.risk', { amount: formatMoneyWithSymbol(threshold, 'IDR') })}</p>}
        </>
      }
      payload={() => {
        const text = reason.read()
        return text ? { accountNo: account.accountNo, reason: text } : undefined
      }}
      effect={
        count && (
          <Facts
            items={[
              { label: t('restrict.after.status'), value: <StatusWord code="ACTIVE" word={word('status.ACTIVE')} /> },
              { label: t('idle.last'), value: formatDate(businessDate, language) },
              { label: t('idle.inactive'), value: formatDate(count.inactiveOn, language) },
              { label: t('idle.dormant'), value: formatDate(count.dormantOn, language) },
            ]}
          />
        )
      }
      note={t('approval.note', { roles: approvers('ACCOUNT_REACTIVATE') })}
      waits
      onClose={onClose}
    >
      <ReasonField id={id} reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}

export function PlaceHoldDialog({ account, onClose }: ServiceProps) {
  const t = useT(accounts)
  const word = useT(common)
  const intent = useIntent()
  const reasonId = 'hold-reason'
  const amountId = 'hold-amount'
  const reason = useReason(reasonId)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string>()
  const { currency, availableBalance } = account
  const parsed = parseAmount(text, currency)
  const amount = parsed.ok ? parsed.value : undefined
  const read = () => {
    if (!parsed.ok) return word(`amount.${parsed.problem}`)
    return compare(parsed.value, availableBalance) > 0 ? t('hold.tooMuch', { amount: formatMoneyWithSymbol(availableBalance, currency) }) : undefined
  }
  return (
    <CommandDialog
      title={t('hold.title', { number: formatAccountNo(account.accountNo) })}
      operation="HOLD_PLACE"
      intent={intent}
      submit={t('hold.place')}
      sending={t('sending')}
      intro={<p>{t('hold.body')}</p>}
      payload={() => {
        setText(tidyAmount(text, currency))
        const found = read()
        setProblem(found)
        if (found || !amount) {
          document.getElementById(amountId)?.focus()
          return undefined
        }
        const why = reason.read()
        return why ? { accountNo: account.accountNo, amount, reason: why } : undefined
      }}
      effect={
        <Position
          currency={currency}
          terms={[
            { label: t('available.now'), value: availableBalance },
            { label: t('hold.new'), value: amount ?? '0.00', sign: '\u2212' },
          ]}
          total={{ label: t('available.after'), value: subtract(availableBalance, amount ?? '0.00') }}
        />
      }
      note={t('noApproval')}
      onClose={onClose}
      onDone={({ result }) => say({ text: t('hold.placed', { hold: result?.holdId ?? '' }), tone: 'ok' })}
    >
      <FieldRow id={amountId} label={t('hold.amount', { currency })} error={problem} hint={problem ? undefined : <AmountEcho text={text} currency={currency} />}>
        <MoneyInput
          id={amountId}
          currency={currency}
          invalid={problem !== undefined}
          hinted={!problem}
          readOnly={intent.locked}
          value={text}
          onChange={(next) => {
            setText(next)
            setProblem(undefined)
          }}
        />
      </FieldRow>
      <ReasonField id={reasonId} reason={reason} readOnly={intent.locked} />
    </CommandDialog>
  )
}

export function ReleaseHoldDialog({ account, hold, onClose }: ServiceProps & { hold: Hold }) {
  const t = useT(accounts)
  const approvers = useApprovers()
  const intent = useIntent()
  return (
    <CommandDialog
      title={t('release.title', { hold: hold.holdId })}
      operation="HOLD_RELEASE"
      intent={intent}
      submit={t('sendForApproval')}
      sending={t('sending')}
      intro={<p>{t('release.body', { reason: hold.reason })}</p>}
      payload={() => ({ holdId: hold.holdId })}
      effect={
        <Position
          currency={account.currency}
          terms={[
            { label: t('available.now'), value: account.availableBalance },
            { label: t('release.amount'), value: hold.amount, sign: '+' },
          ]}
          total={{ label: t('available.after'), value: subtract(account.availableBalance, `-${hold.amount}`) }}
        />
      }
      note={t('approval.note', { roles: approvers('HOLD_RELEASE') })}
      waits
      onClose={onClose}
    />
  )
}

export function OpenVirtualAccountDialog({ account, onClose }: ServiceProps) {
  const t = useT(accounts)
  const intent = useIntent()
  const id = 'va-name'
  const [name, setName] = useState('')
  const [missing, setMissing] = useState(false)
  return (
    <CommandDialog
      title={t('va.open.title')}
      operation="VA_OPEN"
      intent={intent}
      submit={t('va.open')}
      sending={t('sending')}
      intro={<p>{t('va.open.body', { number: formatAccountNo(account.accountNo) })}</p>}
      payload={() => {
        if (name.trim()) return { accountNo: account.accountNo, name: name.trim() }
        setMissing(true)
        document.getElementById(id)?.focus()
        return undefined
      }}
      note={t('noApproval')}
      onClose={onClose}
      onDone={({ result }) => say({ text: t('va.opened', { number: result?.vaNo ?? '' }), tone: 'ok' })}
    >
      <FieldRow id={id} label={t('va.name')} hint={t('va.name.hint')} error={missing ? t('va.name.empty') : undefined}>
        <TextInput
          id={id}
          hinted
          invalid={missing}
          maxLength={140}
          readOnly={intent.locked}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setMissing(false)
          }}
        />
      </FieldRow>
    </CommandDialog>
  )
}

export function CloseVirtualAccountDialog({ item, onClose }: { item: VirtualAccount; onClose: () => void }) {
  const t = useT(accounts)
  const intent = useIntent()
  return (
    <CommandDialog
      title={t('va.close.title')}
      operation="VA_CLOSE"
      intent={intent}
      submit={t('va.close')}
      sending={t('sending')}
      intro={<p>{t('va.close.body')}</p>}
      payload={() => ({ vaNo: item.vaNo })}
      effect={
        <Facts
          layout="pairs"
          items={[
            { label: t('va.number'), value: <Identifier value={item.vaNo} /> },
            { label: t('va.name'), value: item.name },
          ]}
        />
      }
      note={t('noApproval')}
      onClose={onClose}
      onDone={() => say({ text: t('va.closed', { number: item.vaNo }), tone: 'ok' })}
    />
  )
}
