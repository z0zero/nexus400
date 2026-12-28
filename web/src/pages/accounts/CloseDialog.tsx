import { useState } from 'react'
import type { AccountDetail } from '@/data/contract'
import { useTaxRule } from '@/data/tax'
import { useIntent } from '@/data/useIntent'
import { accounts } from '@/i18n/accounts.id'
import { errorText } from '@/i18n/errors'
import { useT, useText } from '@/i18n/core'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { isZero } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { CommandDialog } from '@/ui/ServiceDialog'
import { Entries } from '@/ui/Entries'
import { FieldRow } from '@/ui/Field'
import { Position } from '@/ui/Position'
import { LoadingState } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { useAccount } from '@/ui/useAccountOptions'
import { usePreviewEntries } from '@/ui/usePreviewEntries'
import { useObligations } from './obligations'
import { ReasonField, useReason } from './ReasonField'
import { useApprovers } from './Services'
import { closingLines, closingOf, isTransactional, payoutProblem } from './rules'
import styles from './Accounts.module.css'

const REASON = 'close-reason'
const PAYOUT = 'close-payout'

/** Closing pays out everything the bank owes. What is still open is listed first, because then nothing can be sent. */
export function CloseDialog({ account, onClose }: { account: AccountDetail; onClose: () => void }) {
  const t = useT(accounts)
  const text = useText()
  const toEntries = usePreviewEntries()
  const approvers = useApprovers()
  const intent = useIntent()
  const reason = useReason(REASON)
  const tax = useTaxRule()
  const open = useObligations(account.accountNo)
  const [payoutNo, setPayoutNo] = useState('')
  const [problem, setProblem] = useState<string>()
  const { data: payout } = useAccount(payoutNo)
  const title = t('close.title', { number: formatAccountNo(account.accountNo) })

  if (!tax || !open.ready) {
    return (
      <CommandDialog title={title} operation="ACCOUNT_CLOSE" intent={intent} sending="" intro={<LoadingState />} payload={() => undefined} onClose={onClose} />
    )
  }
  const obstacles = [
    ...(account.restriction === 'DEBIT' || account.restriction === 'ALL' ? [t('close.first.restriction')] : []),
    ...open.holds.filter(({ status }) => status === 'ACTIVE').map(({ holdId }) => t('close.first.hold', { hold: holdId })),
    ...open.deposits.filter(({ status }) => status === 'ACTIVE').map(({ accountNo }) => t('close.first.deposit', { number: formatAccountNo(accountNo) })),
    ...open.loans.filter(({ status }) => status === 'ACTIVE').map(({ accountNo }) => t('close.first.loan', { number: formatAccountNo(accountNo) })),
    ...open.virtualAccounts.filter(({ status }) => status === 'ACTIVE').map(({ vaNo }) => t('close.first.va', { number: vaNo })),
    ...open.orders.map(({ orderId }) => t('close.first.order', { order: orderId })),
  ]
  const closing = closingOf(account, tax)
  const paysOut = !isZero(closing.payout)
  const usable = payout && payoutProblem(account, payout) === undefined ? payout : undefined
  const lines = paysOut && !usable ? [] : closingLines(account, usable, closing)

  const checkPayout = (): string | undefined => {
    if (!paysOut) return undefined
    if (digitsOnly(payoutNo).length !== 12) return t('close.payout.empty')
    if (!payout || !isTransactional(payout)) return t('close.payout.unknown', { number: payoutNo })
    const found = payoutProblem(account, payout)
    return found && (found === 'SAME_ACCOUNT' ? t('close.payout.same') : text(errorText(found)))
  }
  return (
    <CommandDialog
      title={title}
      operation="ACCOUNT_CLOSE"
      intent={intent}
      submit={obstacles.length === 0 ? t('sendForApproval') : undefined}
      sending={t('sending')}
      size="wide"
      intro={
        obstacles.length > 0 ? (
          <>
            <p>{t('close.first')}</p>
            <ul className={styles.obstacles}>
              {obstacles.map((obstacle) => (
                <li key={obstacle}>
                  <StatusWord code="REJECTED" word={obstacle} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p>{t('close.body')}</p>
            {!open.seesLoans && <p>{t('close.loansHidden')}</p>}
            {!open.complete && <p>{t('close.incomplete')}</p>}
          </>
        )
      }
      payload={() => {
        const found = checkPayout()
        setProblem(found)
        if (found) {
          document.getElementById(PAYOUT)?.focus()
          return undefined
        }
        const why = reason.read()
        return why ? { accountNo: account.accountNo, reason: why, ...(paysOut ? { payoutAccountNo: digitsOnly(payoutNo) } : {}) } : undefined
      }}
      effect={
        obstacles.length === 0 && (
          <>
            <Position
              currency={account.currency}
              terms={[
                { label: t('current'), value: account.ledgerBalance },
                { label: t('close.interest'), value: closing.interest, sign: '+' },
                { label: t('close.tax'), value: closing.tax, sign: '\u2212' },
              ]}
              total={{ label: t('close.payout'), value: closing.payout }}
            />
            {paysOut && <Entries title={t('entries.preview')} currency={account.currency} lines={toEntries(lines)} waiting={t('close.waiting')} />}
          </>
        )
      }
      note={obstacles.length === 0 ? t('close.note', { roles: approvers('ACCOUNT_CLOSE') }) : undefined}
      waits
      onClose={onClose}
    >
      {obstacles.length === 0 && (
        <>
          {paysOut && (
            <FieldRow id={PAYOUT} label={t('close.to')} error={problem} hint={problem ? undefined : <AccountEcho text={payoutNo} />}>
              <AccountCombobox
                id={PAYOUT}
                label={t('close.to')}
                invalid={problem !== undefined}
                hinted={!problem}
                readOnly={intent.locked}
                value={payoutNo}
                except={account.accountNo}
                onChange={(next) => {
                  setPayoutNo(next)
                  setProblem(undefined)
                }}
              />
            </FieldRow>
          )}
          <ReasonField id={REASON} reason={reason} readOnly={intent.locked} />
        </>
      )}
    </CommandDialog>
  )
}
