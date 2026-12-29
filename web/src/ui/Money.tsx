import { formatMoney, formatMoneyWithSymbol, type Decimal } from '@/lib/money'

interface MoneyProps {
  value: Decimal
  currency: string
  /** In running text. Tables put the currency in the header instead. */
  symbol?: boolean
}

export function Money({ value, currency, symbol = false }: MoneyProps) {
  return <span className="nowrap">{symbol ? formatMoneyWithSymbol(value, currency) : formatMoney(value, currency)}</span>
}
