import txnCodes from '@contracts/catalog/txn-codes.json'
import { formatDate } from '@/lib/format'
import { translate, type Language } from './core'
import { names } from './names.id'
import { remarks } from './remarks.id'

type Form = readonly [RegExp, keyof (typeof remarks)['en']]

const DEFAULT_REMARK = new Map(txnCodes.txnCodes.map(({ code, name }) => [code, name]))

/** Sentences of the seed, per transaction code. A posting after it carries a text of its request or none. */
const FORMS: Readonly<Record<string, readonly Form[]>> = {
  OPN: [
    [/^Opening position (?<branch>\d{3}) (?<currency>[A-Z]{3})$/, 'opening.position'],
    [/^Opening settlement positions$/, 'opening.settlement'],
    [/^Opening term deposit$/, 'opening.deposit'],
    [/^Opening loan principal$/, 'opening.loan'],
  ],
  ACT: [[/^Term deposit accrual to (?<date>[\d-]+)$/, 'accrual']],
}

const readable = (language: Language, part: string, value: string): string => {
  if (part === 'date') return formatDate(value, language)
  if (part === 'branch') return (names[language] as Record<string, string>)[`branch.${value}`] ?? value
  return value
}

export interface Described {
  txnCode: string
  narrative: string | null
}

/** The description of a journal in the language of the reader. It is empty when it only repeats the type of the journal. */
export function remarkIn(language: Language, { txnCode, narrative }: Described): string {
  if (narrative === null || narrative === DEFAULT_REMARK.get(txnCode)) return ''
  for (const [form, key] of FORMS[txnCode] ?? []) {
    const parts = form.exec(narrative)
    if (parts) return translate(remarks, language, key, Object.fromEntries(Object.entries(parts.groups ?? {}).map(([part, value]) => [part, readable(language, part, value)])))
  }
  return narrative
}
