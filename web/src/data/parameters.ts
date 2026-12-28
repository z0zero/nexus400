import type { TaxRule } from '@/lib/interest'
import type { Schemas } from './contract'
import { useRead } from './query'

type ParameterValues = Schemas['ParameterValueSet']
export type Parameter = ParameterValues['parameters'][number]

/** The parameters in force, by key. Undefined until they are read, so no page shows a guessed limit. */
export function useParameters(when = true): ReadonlyMap<string, Parameter> | undefined {
  const { data } = useRead('params/{set}', { set: 'parameters' }, { when })
  return data && new Map((data as ParameterValues).parameters.map((parameter) => [parameter.key, parameter]))
}

/** The value of one parameter in force right now. A preview must follow a change, so the catalogue file is not enough. */
export const useParameter = (key: string): string | undefined => useParameters()?.get(key)?.value

export function useTaxRule(): TaxRule | undefined {
  const parameters = useParameters()
  const ratePercent = parameters?.get('tax.interest.ratePercent')?.value
  const exemptUpTo = parameters?.get('tax.interest.exemptUpTo')?.value
  return ratePercent !== undefined && exemptUpTo !== undefined ? { ratePercent, exemptUpTo } : undefined
}
