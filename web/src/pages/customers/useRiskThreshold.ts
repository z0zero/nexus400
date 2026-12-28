import { useRead } from '@/data/query'
import { formatMoneyWithSymbol } from '@/lib/money'

/** Debits of a high risk customer from this amount raise a risk flag. Read from the bank, because it is a parameter. */
export function useRiskThreshold(): string | undefined {
  const { data } = useRead('params/{set}', { set: 'parameters' })
  const value = data?.set === 'parameters' ? data.parameters.find(({ key }) => key === 'risk.highRiskCif.idr')?.value : undefined
  return value === undefined ? undefined : formatMoneyWithSymbol(value, 'IDR')
}
