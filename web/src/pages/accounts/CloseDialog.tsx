import { useState } from 'react'
import type { AccountDetail } from '@/data/contract'
import { useTaxRule } from '@/data/parameters'
import { useRecordIntent } from '@/data/useIntent'
import { accounts } from '@/i18n/accounts.id'
import { useT, useText } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { isZero } from '@/lib/money'
import { href } from '@/lib/router'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { FieldRow } from '@/ui/Field'
import { Position } from '@/ui/Position'
import { AlreadyAsked } from '@/ui/posting/AlreadyAsked'
import { CommandDialog } from '@/ui/posting/CommandDialog'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { ReasonField, useReason } from '@/ui/posting/ReasonField'
import { LoadingState } from '@/ui/States'
import { useAccount } from '@/ui/useAccountOptions'
import { wholeNumbers } from '@/ui/wholeNumbers'
import { useObligations } from './obligations'
import { closingLines, closingOf, payoutProblem } from './rules'
import styles from './Accounts.module.css'

const REASON = 'close-reason'
const PAYOUT = 'close-payout'

/** Closing pays out everything the bank owes. What is still open is listed first, because then nothing can be sent. */
export function CloseDialog({ account, onClose }: { account: AccountDetail; onClose: () => void }) {
  const t = useT(accounts)
  const p = useT(posting)
  const text = useText()
  const intent = useRecordIntent('ACCOUNT_CLOSE', account.accountNo)
  const reason = useReason(REASON)
  const tax = useTaxRule()
  const open = useObligations(account)
  const [payoutNo, setPayoutNo] = useState('')
  const [problem, setProblem] = useState<string>()
  const { data: payout } = useAccount(payoutNo)
  const title = t('close.title', { number: formatAccountNo(account.accountNo) })

  if (!tax || !open.ready) {
    return (
      <CommandDialog title={title} operation="ACCOUNT_CLOSE" intent={intent} intro={<LoadingState />} payload={() => undefined} onClose={onClose} />
    )
  }
  const obstacles = [
    ...(account.restriction === 'DEBIT' || account.restriction === 'ALL' ? [{ text: t('close.first.restriction') }] : []),
    ...open.holds.filter(({ status }) => status === 'ACTIVE').map(({ holdId }) => ({ text: t('close.first.hold', { hold: holdId }) })),
    ...open.deposits.filter(({ status }) => status === 'ACTIVE').map(({ accountNo }) => ({ text: t('close.first.deposit', { number: formatAccountNo(accountNo) }), to: `/deposits/${accountNo}` })),
    ...open.loans.filter(({ status }) => status === 'ACTIVE').map(({ accountNo }) => ({ text: t('close.first.loan', { number: formatAccountNo(accountNo) }), to: `/loans/${accountNo}` })),
    ...open.virtualAccounts.filter(({ status }) => status === 'ACTIVE').map(({ vaNo }) => ({ text: t('close.first.va', { number: vaNo }) })),
    ...open.orders.map(({ orderId }) => ({ text: t('close.first.order', { order: orderId }), to: `/payments/orders/${orderId}` })),
  ]
  const closing = closingOf(account, tax)
  const paysOut = !isZero(closing.payout)
  const usable = payout && !payoutProblem(account, payoutNo, payout) ? payout : undefined
  const lines = paysOut && !usable ? [] : closingLines(account, usable, closing)

  return (
    <CommandDialog
      title={title}
      operation="ACCOUNT_CLOSE"
      intent={intent}
      submit={obstacles.length === 0 ? t('close') : undefined}
      size="wide"
      intro={
        obstacles.length > 0 ? (
          <>
            <p>{t('close.first')}</p>
            <ul className={styles.obstacles}>
              {obstacles.map(({ text: what, to }: { text: string; to?: string }) => (
                <li key={what}>{to ? <a href={href(to)}>{wholeNumbers(what)}</a> : what}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p>{t(paysOut ? 'close.body' : 'close.bodyEmpty')}</p>
            <AlreadyAsked operation="ACCOUNT_CLOSE" field="accountNo" number={account.accountNo} />
            {!open.seesLoans && <p>{t('close.loansHidden')}</p>}
            {!open.complete && <p>{t('close.incomplete')}</p>}
          </>
        )
      }
      payload={() => {
        const found = paysOut ? payoutProblem(account, payoutNo, payout) : undefined
        setProblem(found && text(found))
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
            {paysOut && <PreviewEntries title={p('entries')} currency={account.currency} lines={lines} waiting={t('close.waiting')} />}
          </>
        )
      }
      note={t('close.note')}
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
