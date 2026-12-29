import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { formatDate } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'
import { Comparison } from './Comparison'
import { CURRENCIES, dealLines, dealOf, isForeign, rateText, SIDES, type Rate } from './rules'

const REQUESTS: readonly string[] = ['FX_DEAL', 'FX_RATE_SET']
export const isFxRequest = (operation: string): boolean => REQUESTS.includes(operation)

/** The deal as it posts on approval, at the rate in use now. */
function DealEffect({ approval: { payload } }: { approval: ApprovalDetail }) {
  const t = useT(fx)
  const language = useLanguage()
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  const { data: to } = useAccount(textOf(payload, 'toAccountNo'))
  const { data: rates } = useRead('fx/rates', {})
  if (!from || !to || !rates) return null
  const selling = isForeign(from.currency)
  const rate = rates.items.find(({ currency }) => currency === (selling ? from.currency : to.currency))
  if (!rate) return null
  const deal = dealOf(rate, selling, textOf(payload, 'foreignAmount'))
  return (
    <EffectSection
      facts={[
        { label: t('deal.customer'), value: from.customerName },
        { label: t(selling ? 'deal.sells' : 'deal.buys', { currency: deal.currency }), value: formatMoneyWithSymbol(deal.foreign, deal.currency) },
        { label: t(selling ? 'deal.receives' : 'deal.pays'), value: <strong>{formatMoneyWithSymbol(deal.idr, 'IDR')}</strong> },
        { label: t('deal.rate'), value: t(selling ? 'deal.rate.buy' : 'deal.rate.sell', { rate: rateText(deal.rate) }) },
        { label: t('deal.rateDate'), value: formatDate(deal.rateDate, language) },
        { label: t('deal.calc.margin'), value: formatMoneyWithSymbol(deal.margin, 'IDR') },
      ]}
      lines={dealLines(from, to, deal)}
    />
  )
}

/** The rate beside the one it is held against, as the maker saw it. Once decided, only what was asked for: the rate in use may be this one. */
function RateEffect({ approval: { payload, status } }: { approval: ApprovalDetail }) {
  const t = useT(fx)
  const language = useLanguage()
  const currency = CURRENCIES.find((code) => code === textOf(payload, 'currency'))
  if (!currency) return null
  const wanted: Rate = { currency, rateDate: textOf(payload, 'rateDate'), buy: textOf(payload, 'buy'), mid: textOf(payload, 'mid'), sell: textOf(payload, 'sell') }
  const open = status === 'PENDING'
  return (
    <EffectSection
      facts={[
        { label: t('set.currency'), value: `${currency}, ${t(`currency.${currency}`)}` },
        { label: t('set.date'), value: formatDate(wanted.rateDate, language) },
        ...(open ? [] : SIDES.map((side) => ({ label: t(`col.${side}`), value: rateText(wanted[side]) }))),
      ]}
    >
      {open && <Comparison wanted={wanted} />}
    </EffectSection>
  )
}

export const FxEffect = ({ approval }: { approval: ApprovalDetail }) => (approval.operation === 'FX_DEAL' ? <DealEffect approval={approval} /> : <RateEffect approval={approval} />)
