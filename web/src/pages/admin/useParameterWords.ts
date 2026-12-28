import type { Parameter } from '@/data/parameters'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { showValue } from './values'

const WORDS = new Set<string>(Object.keys(admin.en))
type Key = keyof typeof admin.en
/** A parameter added to the contract later shows its key and its English description until it has words here. */
const known = (key: string): key is Key => WORDS.has(key)

export function useParameterWords() {
  const t = useT(admin)
  return {
    name: (key: string): string => (known(`param.${key}`) ? t(`param.${key}` as Key) : key),
    effect: ({ key, description }: Parameter): string => (known(`effect.${key}`) ? t(`effect.${key}` as Key) : description),
    value: (key: string, type: Parameter['type'], value: string): string => (known(`unit.${key}`) ? t(`unit.${key}` as Key, { count: value }) : showValue(type, value)),
    allowed: ({ type, min, max }: Parameter): string => t(`range.${type}`, { min: min ?? 0, max: max ?? '' }),
  }
}
