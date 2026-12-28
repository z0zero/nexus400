import { useCallback } from 'react'
import { useLanguage } from './core'
import { remarkIn, type Described } from './remark'

export function useRemark(): (journal: Described) => string {
  const language = useLanguage()
  return useCallback((journal) => remarkIn(language, journal), [language])
}
