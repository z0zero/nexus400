import type { Account } from '@/data/contract'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { posting } from '@/i18n/posting.id'
import { digitsOnly, formatAccountNo, formatDate } from '@/lib/format'
import { formatMoneyWithSymbol, subtract } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { amountOf } from '@/ui/posting/checks'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { openJournal, useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { Statement } from '@/ui/Statement'
import { useAccount } from '@/ui/useAccountOptions'
import { dealDesk } from './desk'
import styles from './Fx.module.css'
import { checkDeal, dealLines, dealOf, isForeign, otherSides, rateText, type Deal, type DealField } from './rules'

const FORM = 'fx-deal'
const rp = (value: string) => formatMoneyWithSymbol(value, 'IDR')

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
  const p = useT(posting)
  const language = useLanguage()
  const { user } = useSession()
  const work = useWork({
    desk: dealDesk(user?.userId ?? ''),
    operation: 'FX_DEAL',
    // The other side is taken as shown: where only one account fits, nobody has to choose it.
    tidy: (draft) => ({ ...draft, amount: tidyAmount(draft.amount, currency ?? 'USD'), to: to?.accountNo ?? '' }),
    payload: (draft) => ({ fromAccountNo: digitsOnly(draft.from), toAccountNo: draft.to, foreignAmount: amountOf(draft.amount, currency) ?? '0.00' }),
    async check(draft, client) {
      const read = async (accountNo: string) => (accountNo.length === 12 ? readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined)
      const [debit, credit, today] = await Promise.all([read(digitsOnly(draft.from)), read(draft.to), readFresh(client, 'fx/rates', {})])
      const foreign = debit && isForeign(debit.currency) ? debit.currency : credit?.currency
      return checkDeal(draft, debit, credit, today?.items.find((one) => one.currency === foreign))
    },
    onPosted: openJournal,
  })
  const { draft, change, errorOf, readOnly } = work
  const { data: rates } = useRead('fx/rates', {})
  const { data: from } = useAccount(draft.from)
  const { data: own } = useRead('customers/{cifNo}/accounts', { cifNo: from?.cifNo ?? '', size: 200 }, { when: from !== undefined })
  const choices = otherSides(from, own?.items ?? [])
  const to: Account | undefined = choices.find(({ accountNo }) => accountNo === draft.to) ?? (choices.length === 1 ? choices[0] : undefined)
  const currency: string | undefined = from && isForeign(from.currency) ? from.currency : to?.currency
  const rate = rates?.items.find((one) => one.currency === currency)
  // Said as soon as the currency is known, not after the amount was typed for nothing.
  const expired = rate && !rate.usable ? rate : undefined
  const amount = amountOf(draft.amount, currency)
  const deal = from && to && rate?.usable && amount ? dealOf(rate, isForeign(from.currency), amount) : undefined
  const lines = from && to && deal ? dealLines(from, to, deal) : []
  const policy = usePolicy('FX_DEAL', deal?.idr)
  const control = (field: DealField) => ({ id: `${FORM}-${field}`, invalid: errorOf(field) !== undefined })
  const row = (field: DealField) => ({ id: `${FORM}-${field}`, error: errorOf(field) })

  const direction = deal ? t(deal.selling ? 'deal.sells' : 'deal.buys', { currency: deal.currency }) : ''
  const counterValue = t(deal?.selling ? 'deal.receives' : 'deal.pays')
  const dealRate = deal && t(deal.selling ? 'deal.rate.buy' : 'deal.rate.sell', { rate: rateText(deal.rate) })
  const noOtherSide = from !== undefined && own !== undefined && choices.length === 0
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('deal.title')}
      code="NXFXD02"
      sub={t('deal.sub')}
      back="/fx"
      reviewLabel={t('deal.review')}
      review={
        !from || !to || !deal ? undefined : {
          title: t('deal.reviewTitle'),
          post: t('deal.send'),
          policy,
          facts: [
            { label: t('deal.customer'), value: from.customerName },
            { label: p('from'), value: <Identifier value={from.accountNo} /> },
            { label: p('to'), value: <Identifier value={to.accountNo} /> },
            { label: direction, value: <strong>{formatMoneyWithSymbol(deal.foreign, deal.currency)}</strong> },
            { label: t('deal.rate'), value: `${dealRate}, ${formatDate(deal.rateDate, language)}` },
            { label: counterValue, value: <strong>{rp(deal.idr)}</strong> },
            { label: t('deal.calc.margin'), value: rp(deal.margin) },
          ],
          children: <PreviewEntries title={p('entries')} lines={lines} />,
        }
      }
      aside={
        <>
          {deal && (
            <EffectBlock>
              <Facts
                layout="pairs"
                items={[
                  { label: counterValue, value: <strong className={styles.lead}>{rp(deal.idr)}</strong> },
                  { label: direction, value: formatMoneyWithSymbol(deal.foreign, deal.currency) },
                  { label: t('deal.rate'), value: dealRate },
                  { label: t('deal.rateDate'), value: formatDate(deal.rateDate, language) },
                ]}
              />
            </EffectBlock>
          )}
          {deal && <Calculation deal={deal} />}
          <PreviewEntries title={p('entries')} lines={lines} waiting={expired ? t('deal.expired', { currency: expired.currency, date: formatDate(expired.rateDate, language) }) : t('deal.waiting')} />
          {(deal || policy.blocked) && <PolicyNote policy={policy} />}
        </>
      }
    >
      <FieldRow {...row('from')} label={p('from')} hint={from ? <AccountEcho text={draft.from} /> : t('deal.from.hint')}>
        <AccountCombobox {...control('from')} readOnly={readOnly} hinted label={p('from')} value={draft.from} onChange={(value) => change({ from: value })} />
      </FieldRow>
      <FieldRow {...row('to')} label={p('to')} hint={noOtherSide ? t('deal.to.none', { name: from.customerName }) : to ? <AccountEcho text={to.accountNo} /> : t('deal.to.hint')}>
        <Select {...control('to')} hinted disabled={readOnly || choices.length === 0} value={to?.accountNo ?? ''} onChange={(event) => change({ to: event.target.value })}>
          {!to && <option value="">{from ? t('deal.to.choose') : t('deal.to.wait')}</option>}
          {choices.map((account) => (
            <option key={account.accountNo} value={account.accountNo}>
              {formatAccountNo(account.accountNo)}, {account.currency}
            </option>
          ))}
        </Select>
      </FieldRow>
      <FieldRow {...row('amount')} label={currency ? t('deal.amount', { currency }) : t('deal.amount.any')} hint={errorOf('amount') || !currency ? undefined : <AmountEcho text={draft.amount} currency={currency} />}>
        <MoneyInput {...control('amount')} readOnly={readOnly} hinted={!errorOf('amount') && currency !== undefined} currency={currency ?? 'USD'} value={draft.amount} onChange={(value) => change({ amount: value })} />
      </FieldRow>
    </WorkPage>
  )
}
