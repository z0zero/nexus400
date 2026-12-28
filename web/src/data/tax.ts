import type { TaxRule } from '@/lib/interest'
import { useRead } from './query'

/** Tax parameters in force right now. A preview must follow a parameter change, so the catalogue file is not enough. */
export function useTaxRule(): TaxRule | undefined {
  const { data } = useRead('params/{set}', { set: 'parameters' })
  const valueOf = (key: string) => (data?.set === 'parameters' ? data.parameters.find((parameter) => parameter.key === key)?.value : undefined)
  const ratePercent = valueOf('tax.interest.ratePercent')
  const exemptUpTo = valueOf('tax.interest.exemptUpTo')
  return ratePercent !== undefined && exemptUpTo !== undefined ? { ratePercent, exemptUpTo } : undefined
}
