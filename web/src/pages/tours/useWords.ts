import { authorityOf } from '@/data/catalog'
import { useSession } from '@/data/session'
import { useLanguage, useT, type Values } from '@/i18n/core'
import { tours } from '@/i18n/tours.id'
import { formatAccountNo, formatDate } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import type { Facts, TourId } from './progress'
import { ACCOUNTS, CHECKER, LARGE, OPERATOR, SMALL, TELLER } from './steps'

type Part = 'title' | 'body' | 'done'

/** The texts of a step, with the names, accounts, amounts and references of this bank. */
export function useWords(): (tour: TourId, step: string, part: Part, facts?: Facts) => string {
  const t = useT(tours)
  const language = useLanguage()
  const { users } = useSession()
  const nameOf = (id: string) => users.find(({ userId }) => userId === id)?.name ?? id
  const fixed: Values = {
    teller: nameOf(TELLER),
    checker: nameOf(CHECKER),
    operator: nameOf(OPERATOR),
    auditor: nameOf('AUDITOR01'),
    authority: formatMoneyWithSymbol(authorityOf('TELLER', 'IDR'), 'IDR'),
    small: formatMoneyWithSymbol(SMALL, 'IDR'),
    large: formatMoneyWithSymbol(LARGE, 'IDR'),
    dina: formatAccountNo(ACCOUNTS.dina),
    raka: formatAccountNo(ACCOUNTS.raka),
    bahari: formatAccountNo(ACCOUNTS.bahari),
  }
  return (tour, step, part, facts = {}) => {
    const dates = Object.fromEntries(['day', 'opened'].flatMap((name) => (facts[name] ? [[name, formatDate(facts[name], language)]] : [])))
    return t(`${tour}.${step}.${part}` as Parameters<typeof t>[0], { ...fixed, ...facts, ...dates })
  }
}
