import { useParameter } from '@/data/parameters'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { formatDate } from '@/lib/format'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { EffectBlock } from '@/ui/posting/EffectBlock'
import { changeText, effectOf, rateDifference, rateText, SIDES, type Rate } from './rules'

/** The new rate beside the one it is held against, and what it changes for deals. */
export function Comparison({ wanted }: { wanted: Rate }) {
  const t = useT(fx)
  const language = useLanguage()
  const { currency, rateDate } = wanted
  const { data: day } = useRead('system/business-day', {})
  const { data: rates } = useRead('fx/rates', {})
  const { data: sameDate } = useRead('fx/rates/history', { currency, from: rateDate, to: rateDate })
  const maxAge = useParameter('fx.rate.maxAgeDays')
  if (!day || !rates || !sameDate) return null
  const latest = rates.items.find((rate) => rate.currency === currency)
  const { before, effect } = effectOf(wanted, latest, sameDate.items[0], day.businessDate, maxAge)
  const named = (date: string | undefined) => (date ? formatDate(date, language) : '')
  const inUse = before !== undefined && before.rateDate === latest?.rateDate && latest.usable
  const columns: readonly Column<(typeof SIDES)[number]>[] = [
    { id: 'side', header: t('set.col.rate'), cell: (side) => t(`col.${side}`) },
    ...(before
      ? ([{ id: 'before', header: inUse ? t('set.col.before') : t('set.col.dated', { date: named(before.rateDate) }), align: 'end', cell: (side) => rateText(before[side]) }] satisfies Column<(typeof SIDES)[number]>[])
      : []),
    { id: 'after', header: t('set.col.after'), align: 'end', cell: (side) => <strong>{rateText(wanted[side])}</strong> },
    ...(before ? ([{ id: 'change', header: t('set.col.change'), align: 'end', cell: (side) => changeText(rateDifference(wanted[side], before[side])) }] satisfies Column<(typeof SIDES)[number]>[]) : []),
  ]
  return (
    <>
      <LedgerTable caption={t('set.caption')} columns={columns} rows={SIDES} rowKey={(side) => side} rowName={(side) => t(`col.${side}`)} tabular />
      <EffectBlock>
        <p>{t(`set.effect.${effect}`, { currency, date: named(rateDate), latest: named(latest?.rateDate), days: maxAge ?? '' })}</p>
      </EffectBlock>
    </>
  )
}
