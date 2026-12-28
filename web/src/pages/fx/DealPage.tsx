import { useState } from 'react'
import { authorityOf } from '@/data/catalog'
import { useBank } from '@/data/context'
import { showResult, useDesk } from '@/data/desk'
import { completeLines } from '@/data/posting'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { fx } from '@/i18n/fx.id'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { digitsOnly, formatAccountNo, formatDate } from '@/lib/format'
import { openPrompt, useKeys } from '@/lib/keys'
import { compare, formatMoney, formatMoneyWithSymbol, parseAmount, subtract } from '@/lib/money'
import { goBack } from '@/lib/router'
import { JournalEntries } from '@/pages/journal/lines'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Button } from '@/ui/Button'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select } from '@/ui/Field'
import { EffectFacts, EffectNote, FormSheet } from '@/ui/FormSheet'
import { Identifier } from '@/ui/Identifier'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { ReviewDialog } from '@/ui/ReviewDialog'
import { Page } from '@/ui/Sheet'
import { Statement } from '@/ui/Statement'
import { useAccount } from '@/ui/useAccountOptions'
import { useIntentMessage } from '@/ui/useIntentMessage'
import { dealDesk } from './desk'
import { checkDeal, dealLines, dealOf, isForeign, otherSides, rateText, type Deal, type DealField, type Problem } from './rules'
import styles from './Fx.module.css'

const FORM = 'fx-deal'
const idOf = (field: DealField) => `fx-${field}`

/** From the middle rate to the amount of the customer, with the margin of the bank in between. */
function Calculation({ deal }: { deal: Deal }) {
  const t = useT(fx)
  const amount = formatMoneyWithSymbol(deal.foreign, deal.currency)
  return (
    <Statement
      caption={t('deal.calc')}
      header={t('deal.calc.amount')}
      currency="IDR"
      rows={[
        { id: 'middle', label: t('deal.calc.middle'), detail: t('deal.calc.basis', { amount, rate: rateText(deal.middle) }), value: deal.atMiddle },
        { id: 'margin', label: t('deal.calc.margin'), detail: t('deal.margin.help'), value: deal.selling ? subtract('0.00', deal.margin) : deal.margin },
      ]}
      total={{ label: t(deal.selling ? 'deal.receives' : 'deal.pays'), value: deal.idr }}
    />
  )
}

export default function DealPage() {
  const t = useT(fx)
  const word = useT(common)
  const text = useText()
  const language = useLanguage()
  const { client } = useBank()
  const { user } = useSession()
  const { draft, change, clear, intent, readOnly } = useDesk(dealDesk)
  const { data: rates } = useRead('fx/rates', {})
  const { data: from } = useAccount(draft.from)
  const { data: own } = useRead('customers/{cifNo}/accounts', { cifNo: from?.cifNo ?? '', size: 200 }, { when: from !== undefined })
  const [found, setFound] = useState<readonly Problem<DealField>[]>([])
  const [attempt, setAttempt] = useState(0)

  const choices = otherSides(from, own?.items ?? [])
  const to = choices.find(({ accountNo }) => accountNo === draft.to) ?? (choices.length === 1 ? choices[0] : undefined)
  const currency = from && isForeign(from.currency) ? from.currency : to?.currency
  const rate = rates?.items.find((one) => one.currency === currency)
  const amount = parseAmount(draft.amount, currency ?? 'USD')
  const deal = from && to && rate?.usable && amount.ok ? dealOf(rate, isForeign(from.currency), amount.value) : undefined
  const lines = from && to && deal ? completeLines(dealLines(from, to, deal)) : []
  const authority = authorityOf(user?.role ?? '', 'IDR')
  const needsApproval = deal !== undefined && compare(deal.idr, authority) > 0
  const note = needsApproval ? word('send.overAuthority', { limit: formatMoneyWithSymbol(authority, 'IDR') }) : word('send.posts')

  const problems = found.map((problem) => ({ field: idOf(problem.field), text: text(problem.text) }))
  const errorOf = (field: DealField) => problems.find((problem) => problem.field === idOf(field))?.text
  const edit = (next: Partial<typeof draft>) => {
    change(next)
    setFound((current) => current.filter(({ field }) => !(field in next) && !(field === 'to' && 'from' in next)))
  }
  const review = async () => {
    if (readOnly) return
    change({ amount: tidyAmount(draft.amount, currency ?? 'USD'), ...(to && { to: to.accountNo }) }) // Enter submits without leaving the field
    const accountNo = digitsOnly(draft.from)
    const account = accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }).catch(() => from) : undefined
    const problemsNow = checkDeal(draft, account, to, rate)
    setFound(problemsNow)
    setAttempt((count) => count + 1)
    if (problemsNow.length === 0) intent.setPhase({ at: 'REVIEW' })
  }
  const send = async () => {
    if (from && to && deal) showResult(await intent.send('FX_DEAL', { fromAccountNo: from.accountNo, toAccountNo: to.accountNo, foreignAmount: deal.foreign }))
  }

  useKeys([
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(idOf('from'))?.focus() },
    { key: 'F12', label: word('key.cancel'), run: () => goBack('/fx') },
  ])
  usePageMessage(useIntentMessage(intent.phase, { text: t('deal.message') }, problems))
  usePrimaryAction(intent.locked ? undefined : { label: t('deal.review'), form: FORM })

  const direction = deal ? t(deal.selling ? 'deal.sells' : 'deal.buys', { currency: deal.currency }) : ''
  const dealRate = deal && t(deal.selling ? 'deal.rate.buy' : 'deal.rate.sell', { rate: rateText(deal.rate) })
  const noOtherSide = from !== undefined && own !== undefined && choices.length === 0
  const amountLabel = currency ? t('deal.amount', { currency }) : t('deal.amount.any')
  return (
    <Page title={t('deal.title')} code="NXFXD02" sub={t('deal.sub')} tools={!intent.locked && (draft.from || draft.amount) ? <Button onClick={clear}>{word('form.clear')}</Button> : undefined}>
      <IntentOutcome intent={intent} onSettled={showResult} refused={word('send.refused')} />
      <FormSheet
        id={FORM}
        onSubmit={() => void review()}
        problems={problems}
        attempt={attempt}
        fields={
          <>
            <FieldRow id={idOf('from')} label={t('deal.from')} error={errorOf('from')} hint={from ? <AccountEcho text={draft.from} /> : t('deal.from.hint')}>
              <AccountCombobox id={idOf('from')} hinted invalid={Boolean(errorOf('from'))} readOnly={readOnly} label={t('deal.from')} value={draft.from} onChange={(value) => edit({ from: value })} />
            </FieldRow>
            <FieldRow id={idOf('to')} label={t('deal.to')} error={errorOf('to')} hint={noOtherSide ? t('deal.to.none', { name: from.customerName }) : to ? <AccountEcho text={to.accountNo} /> : t('deal.to.hint')}>
              <Select id={idOf('to')} hinted invalid={Boolean(errorOf('to'))} disabled={readOnly || choices.length === 0} value={to?.accountNo ?? ''} onChange={(event) => edit({ to: event.target.value })}>
                {!to && <option value="">{from ? t('deal.to.choose') : t('deal.to.wait')}</option>}
                {choices.map((account) => (
                  <option key={account.accountNo} value={account.accountNo}>
                    {formatAccountNo(account.accountNo)}, {account.currency}
                  </option>
                ))}
              </Select>
            </FieldRow>
            <FieldRow id={idOf('amount')} label={amountLabel} error={errorOf('amount')} hint={errorOf('amount') || !currency ? undefined : <AmountEcho text={draft.amount} currency={currency} />}>
              <MoneyInput id={idOf('amount')} hinted={!errorOf('amount') && currency !== undefined} invalid={Boolean(errorOf('amount'))} readOnly={readOnly} currency={currency ?? 'USD'} value={draft.amount} onChange={(value) => edit({ amount: value })} />
            </FieldRow>
          </>
        }
        effect={
          <>
            {deal && (
              <EffectFacts>
                <Facts
                  items={[
                    { label: t(deal.selling ? 'deal.receives.idr' : 'deal.pays.idr'), value: <strong className={styles.lead}>{formatMoney(deal.idr, 'IDR')}</strong> },
                    { label: direction, value: formatMoney(deal.foreign, deal.currency) },
                    { label: t('deal.rate'), value: dealRate },
                    { label: t('deal.rateDate'), value: formatDate(deal.rateDate, language) },
                  ]}
                />
              </EffectFacts>
            )}
            {deal && <Calculation deal={deal} />}
            {lines.length > 0 ? <JournalEntries title={t('deal.entries')} lines={lines} /> : <Entries title={t('deal.entries')} currency="IDR" lines={[]} waiting={t('deal.waiting')} />}
            {deal && <EffectNote>{note}</EffectNote>}
          </>
        }
      />
      {from && to && deal && (
        <ReviewDialog
          title={t('deal.reviewTitle')}
          phase={intent.phase.at}
          submit={needsApproval ? t('request.send') : t('deal.send')}
          note={note}
          onSubmit={() => void send()}
          onChange={() => intent.setPhase({ at: 'DRAFT' })}
          facts={[
            { label: t('deal.customer'), value: from.customerName },
            { label: t('deal.from'), value: <Identifier value={from.accountNo} /> },
            { label: t('deal.to'), value: <Identifier value={to.accountNo} /> },
            { label: direction, value: <strong>{formatMoney(deal.foreign, deal.currency)}</strong> },
            { label: t('deal.rate'), value: `${dealRate}, ${formatDate(deal.rateDate, language)}` },
            { label: t(deal.selling ? 'deal.receives.idr' : 'deal.pays.idr'), value: <strong>{formatMoney(deal.idr, 'IDR')}</strong> },
            { label: t('deal.calc.margin'), value: formatMoney(deal.margin, 'IDR') },
          ]}
        >
          <JournalEntries title={t('deal.entries')} lines={lines} />
        </ReviewDialog>
      )}
    </Page>
  )
}
