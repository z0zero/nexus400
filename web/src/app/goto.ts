import type { TextRef } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { fill } from '@/i18n/core'
import { isAllowed, type PageRoute } from './area'
import { MENU } from './routes'

export interface Destination {
  path: string
  /** Number, code or reference, shown in the mono column. */
  mark: string
  label: TextRef
}

const labelled = (key: 'goto.reference' | 'goto.approval' | 'goto.customer' | 'goto.account', value: string): TextRef => {
  const { en, id } = nav.ref(key)
  return { en: fill(en, { value }), id: fill(id, { value }) }
}

/**
 * Reads a menu number, a screen code, a reference, an account, a CIF number or a page name.
 * Without input it offers what the user may open. A typed number finds every page, which then names the role it needs.
 */
export function destinations(input: string, can: (permission: string) => boolean): readonly Destination[] {
  const text = input.trim()
  const upper = text.toUpperCase()
  if (/^NX[1-9]\d*$/.test(upper)) return [{ path: `/journal/${upper}`, mark: upper, label: labelled('goto.reference', upper) }]
  if (/^AP[1-9]\d*$/.test(upper)) return [{ path: `/approvals/${upper}`, mark: upper, label: labelled('goto.approval', upper) }]
  if (/^[\d-]+$/.test(text)) {
    const digits = digitsOnly(text)
    if (digits.length === 12) return [{ path: `/journal?account=${digits}`, mark: formatAccountNo(digits), label: labelled('goto.account', formatAccountNo(digits)) }]
    if (digits.length === 10) return [{ path: `/customers/${digits}`, mark: digits, label: labelled('goto.customer', digits) }]
  }
  const words = text.toLowerCase()
  const matches = (option: number, route: PageRoute) => String(option).startsWith(text) || route.code.startsWith(upper) || route.title.en.toLowerCase().includes(words) || route.title.id.toLowerCase().includes(words)
  const options = MENU.filter(({ option, route }) => (text ? matches(option, route) : isAllowed(route, can)))
  // An exact number wins over longer ones that begin with it.
  return options.sort((left, right) => Number(String(right.option) === text) - Number(String(left.option) === text)).map(({ option, route }) => ({ path: route.path, mark: String(option), label: route.title }))
}
