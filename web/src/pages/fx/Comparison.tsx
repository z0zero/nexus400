import { useT } from '@/i18n/core'
import { fx } from '@/i18n/fx.id'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { changeText, rateDifference, rateText, SIDES, type Rate } from './rules'

/** What deals use before and after. A rate for a past date may change nothing for them. */
export function Comparison({ before, after }: { before: Rate | undefined; after: Rate }) {
  const t = useT(fx)
  const columns: readonly Column<(typeof SIDES)[number]>[] = [
    { id: 'side', header: t('set.col.rate'), cell: (side) => t(`col.${side}`) },
    { id: 'before', header: t('set.col.before'), align: 'end', cell: (side) => before && rateText(before[side]) },
    { id: 'after', header: t('set.col.after'), align: 'end', cell: (side) => <strong>{rateText(after[side])}</strong> },
    { id: 'change', header: t('set.col.change'), align: 'end', cell: (side) => before && changeText(rateDifference(after[side], before[side])) },
  ]
  return <LedgerTable caption={t('set.caption')} columns={columns} rows={SIDES} rowKey={(side) => side} rowName={(side) => t(`col.${side}`)} tabular />
}
