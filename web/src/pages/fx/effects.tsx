import type { ApprovalDetail } from '@/data/contract'
import { completeLines } from '@/data/posting'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { formatDate } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { JournalEntries } from '@/pages/journal/lines'
import { Facts } from '@/ui/Facts'
import { Section } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'
import { Comparison } from './Comparison'
import { CURRENCIES, dealLines, dealOf, isForeign, rateText, type Rate } from './rules'

type Payload = ApprovalDetail['payload']
const textOf = (payload: Payload, field: string): string => (typeof payload[field] === 'string' ? payload[field] : '')

/** The deal as it posts on approval, at the rate in use now. */
export function DealEffect({ payload }: { payload: Payload }) {
  const t = useT(fx)
  const language = useLanguage()
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  const { data: to } = useAccount(textOf(payload, 'toAccountNo'))
  const { data: rates } = useRead('fx/rates', {})
  if (!from || !to || !rates) return null
  const selling = isForeign(from.currency)
  const rate = rates.items.find(({ currency }) => currency === (selling ? from.currency : to.currency))
  const deal = rate && dealOf(rate, selling, textOf(payload, 'foreignAmount'))
  if (!deal) return null
  return (
    <>
      <Section title={t('deal.title')}>
        <Facts
          items={[
            { label: t('deal.customer'), value: from.customerName },
            { label: t(selling ? 'deal.sells' : 'deal.buys', { currency: deal.currency }), value: formatMoney(deal.foreign, deal.currency) },
            { label: t(selling ? 'deal.receives.idr' : 'deal.pays.idr'), value: <strong>{formatMoney(deal.idr, 'IDR')}</strong> },
            { label: t('deal.rate'), value: t(selling ? 'deal.rate.buy' : 'deal.rate.sell', { rate: rateText(deal.rate) }) },
            { label: t('deal.rateDate'), value: formatDate(deal.rateDate, language) },
            { label: t('deal.calc.margin'), value: formatMoney(deal.margin, 'IDR') },
          ]}
        />
      </Section>
      <Section title={t('deal.entries')} flush>
        <JournalEntries title={t('deal.entries')} lines={completeLines(dealLines(from, to, deal))} />
      </Section>
    </>
  )
}

/** The rate beside the one in use. */
export function RateEffect({ payload }: { payload: Payload }) {
  const t = useT(fx)
  const language = useLanguage()
  const { data: rates } = useRead('fx/rates', {})
  const currency = CURRENCIES.find((code) => code === textOf(payload, 'currency'))
  if (!rates || !currency) return null
  const after: Rate = { currency, rateDate: textOf(payload, 'rateDate'), buy: textOf(payload, 'buy'), mid: textOf(payload, 'mid'), sell: textOf(payload, 'sell') }
  return (
    <Section title={t('set.table')} note={<>{currency}, {t(`currency.${currency}`)}<br />{formatDate(after.rateDate, language)}</>} flush>
      <Comparison before={rates.items.find((rate) => rate.currency === currency)} after={after} />
    </Section>
  )
}
