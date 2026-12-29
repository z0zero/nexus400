import { useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { Choice } from '@/ui/Choice'
import { StatusWord } from '@/ui/StatusWord'
import { BANK_RAILS, railFits, suggestedRail, type BankRail } from './rules'

const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

interface RailChoiceProps {
  id: string
  amount: Decimal | undefined
  /** What the person chose, or empty while the amount decides. */
  value: string
  onChange: (rail: BankRail | '') => void
  error?: string
  readOnly: boolean
}

/** The three ways to another bank with their price. The amount rules some of them out and suggests the cheapest of the rest. */
export function RailChoice({ id, amount, value, onChange, error, readOnly }: RailChoiceProps) {
  const t = useT(words)
  const suggested = suggestedRail(amount)
  return (
    <Choice
      id={id}
      label={t('rail')}
      value={(value || suggested || '') as BankRail | ''}
      // Choosing what is suggested anyway lets the amount decide again.
      onChange={(rail) => onChange(rail === suggested ? '' : rail)}
      readOnly={readOnly}
      error={error}
      options={BANK_RAILS.map(({ rail, name, minAmount, maxAmount, fee }) => {
        const possible = amount === undefined || railFits(rail, amount)
        const range = rail === 'RTGS' ? t('rail.from', { min: rp(minAmount) }) : t('rail.upTo', { max: rp(maxAmount) })
        return {
          value: rail as BankRail,
          label: name,
          mark: rail === suggested && <StatusWord code="ACTIVE" word={t('rail.suits')} />,
          price: t('rail.fee', { fee: rp(fee) }),
          detail: `${t(`rail.${rail as BankRail}`)} ${possible ? range : t('rail.notFor', { range })}`,
          impossible: !possible,
        }
      })}
    />
  )
}
