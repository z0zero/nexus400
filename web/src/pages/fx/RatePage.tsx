import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { posting } from '@/i18n/posting.id'
import { formatDate } from '@/lib/format'
import { FieldRow, Select, TextInput } from '@/ui/Field'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { usePolicy } from '@/ui/posting/usePolicy'
import { openJournal, useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { Comparison } from './Comparison'
import { rateDesk } from './desk'
import { checkRate, CURRENCIES, rateOf, rateText, SIDES, tidyRate, type RateField } from './rules'

const FORM = 'fx-rate'

export default function RatePage() {
  const t = useT(fx)
  const p = useT(posting)
  const language = useLanguage()
  const { user } = useSession()
  const { data: day } = useRead('system/business-day', {})
  const { data: rates } = useRead('fx/rates', {})
  const { data: history } = useRead('fx/rates/history', { size: 200 })
  const businessDate = day?.businessDate ?? ''
  const work = useWork({
    desk: rateDesk(user?.userId ?? ''),
    operation: 'FX_RATE_SET',
    tidy: (draft) => ({ ...draft, buy: tidyRate(draft.buy), mid: tidyRate(draft.mid), sell: tidyRate(draft.sell) }),
    payload: (draft) => rateOf(draft, businessDate)!, // checked before the review opens
    check: async (draft) => checkRate(draft, businessDate),
    onPosted: openJournal, // the policy always asks for approval, so this is only a safeguard
  })
  const { draft, change, errorOf, readOnly } = work
  const policy = usePolicy('FX_RATE_SET')
  const wanted = rateOf(draft, businessDate)
  const inUse = rates?.items.find(({ currency }) => currency === draft.currency)
  const replaced = wanted && history?.items.find(({ currency, rateDate }) => currency === wanted.currency && rateDate === wanted.rateDate)
  const onlyHistory = wanted && inUse && inUse.rateDate > wanted.rateDate
  const control = (field: RateField) => ({ id: `${FORM}-${field}`, invalid: errorOf(field) !== undefined })
  const row = (field: RateField) => ({ id: `${FORM}-${field}`, error: errorOf(field) })

  const rateField = (side: (typeof SIDES)[number], hint?: string) => (
    <FieldRow {...row(side)} label={t(`set.${side}`)} hint={errorOf(side) ? undefined : hint}>
      <TextInput
        {...control(side)}
        readOnly={readOnly}
        hinted={!errorOf(side) && hint !== undefined}
        numeric
        inputMode="decimal"
        value={draft[side]}
        placeholder={inUse && rateText(inUse[side])}
        onChange={(event) => change({ [side]: event.target.value })}
        onBlur={() => change({ [side]: tidyRate(draft[side]) })}
      />
    </FieldRow>
  )
  const effect = wanted && (
    <>
      <Comparison before={inUse} after={wanted} />
      <EffectBlock>
        {replaced && <p>{t('set.effect.replace', { currency: wanted.currency, date: formatDate(wanted.rateDate, language) })}</p>}
        {onlyHistory ? <p>{t('set.effect.history', { date: formatDate(inUse.rateDate, language) })}</p> : !replaced && <p>{t('set.effect.new')}</p>}
      </EffectBlock>
    </>
  )
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('set.title')}
      code="NXFXD03"
      sub={t('set.sub')}
      back="/fx"
      resting={t('set.message')}
      prompt={false}
      reviewLabel={t('set.review')}
      review={
        wanted && {
          title: t('set.reviewTitle'),
          post: p('submit'),
          policy,
          facts: [
            { label: t('set.currency'), value: `${wanted.currency}, ${t(`currency.${wanted.currency as (typeof CURRENCIES)[number]}`)}` },
            { label: t('set.date'), value: formatDate(wanted.rateDate, language) },
          ],
          children: effect,
        }
      }
      aside={
        <>
          {effect ?? (
            <EffectBlock>
              <p className="help">{t('set.waiting')}</p>
            </EffectBlock>
          )}
          <PolicyNote policy={policy} />
        </>
      }
    >
      <FieldRow {...row('currency')} label={t('set.currency')}>
        <Select {...control('currency')} disabled={readOnly} value={draft.currency} onChange={(event) => change({ currency: event.target.value })}>
          <option value="">{t('set.currency.choose')}</option>
          {CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}, {t(`currency.${code}`)}
            </option>
          ))}
        </Select>
      </FieldRow>
      <FieldRow {...row('rateDate')} label={t('set.date')} hint={errorOf('rateDate') ? undefined : t('set.date.hint')}>
        <TextInput {...control('rateDate')} readOnly={readOnly} type="date" hinted={!errorOf('rateDate')} max={businessDate} value={draft.rateDate || businessDate} onChange={(event) => change({ rateDate: event.target.value })} />
      </FieldRow>
      {rateField('buy', t('set.buy.hint'))}
      {rateField('mid')}
      {rateField('sell', t('set.sell.hint'))}
    </WorkPage>
  )
}
