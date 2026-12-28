import type { Schemas } from './contract'
import { useRead } from './query'

type ParameterValues = Schemas['ParameterValueSet']
export type Parameter = ParameterValues['parameters'][number]

/** The parameters in force, by key. Undefined until they are read, so no page shows a guessed limit. */
export function useParameters(when = true): ReadonlyMap<string, Parameter> | undefined {
  const { data } = useRead('params/{set}', { set: 'parameters' }, { when })
  return data && new Map((data as ParameterValues).parameters.map((parameter) => [parameter.key, parameter]))
}
