import txnCodes from '@contracts/catalog/txn-codes.json'
import { formatAccountNo, formatDate } from '@/lib/format'
import { formatDecimal } from '@/lib/money'
import { translate, type Language } from './core'
import { names } from './names.id'
import { remarks } from './remarks.id'

type Form = readonly [RegExp, keyof (typeof remarks)['en']]

const DEFAULT_REMARK = new Map(txnCodes.txnCodes.map(({ code, name }) => [code, name]))
const DUE: Form = [/^Instalment (?<number>\d+) of (?<account>\d+) due (?<date>[\d-]+)$/, 'instalmentDue']
const ARRIVAL: Form = [/^(?<rail>.+?) from (?<who>.+)$/, 'arrival']
const ACCRUAL: Form = [/^(?:Interest|Term deposit) accrual to (?<date>[\d-]+)$/, 'accrual']

/** Sentences of the engines, per transaction code. The server and the simulation word some of them differently. A code that is not listed has a description typed by a person, or no words at all. */
const FORMS: Readonly<Record<string, readonly Form[]>> = {
  OPN: [
    [/^Opening position (?<branch>\d{3}) (?<currency>[A-Z]{3})$/, 'opening.position'],
    [/^Opening settlement positions$/, 'opening.settlement'],
    [/^Opening term deposit$/, 'opening.deposit'],
    [/^Opening loan principal$/, 'opening.loan'],
  ],
  PAY: [[/^Payroll (?<batch>.+)$/, 'payroll']],
  FXD: [
    [/^Customer sells (?<currency>[A-Z]{3}) at (?<rate>[\d.]+)$/, 'sells'],
    [/^Customer buys (?<currency>[A-Z]{3}) at (?<rate>[\d.]+)$/, 'buys'],
  ],
  EXO: [[/^(?<rail>.+?) to (?<who>.+)$/, 'sent']],
  EXS: [[/^Settlement of (?<order>\S+)$/, 'settlement']],
  EXI: [ARRIVAL],
  SUS: [ARRIVAL],
  SUR: [
    [/^Suspense (?<item>\S+) credited$/, 'credited'],
    [/^Credit of (?<item>\S+)$/, 'credited'],
    [/^Suspense (?<item>\S+) returned$/, 'returned'],
    [/^Return of (?<item>\S+)$/, 'returned'],
  ],
  VAP: [[/^Payment to (?<number>\d+)$/, 'virtual']],
  REV: [
    [/^Settlement withdrawn: (?<order>\S+)$/, 'reversal.withdrawn'],
    [/^Rejected by rail: (?<order>\S+)$/, 'reversal.rejected'],
    [/^Return of (?<order>PO\d+)$/, 'reversal.rejected'],
    [/^Reversal of (?<reference>\S+): (?<reason>.+)$/, 'reversal'],
  ],
  LNI: [DUE],
  LNR: [[/^Instalment (?<number>\d+) of (?<account>\d+)$/, 'instalment']],
  LNO: [[/^Payoff of (?<account>\d+)$/, 'payoff']],
  TDM: [[/^Term deposit maturity (?<date>[\d-]+)$/, 'maturity']],
  ACS: [ACCRUAL],
  ACT: [ACCRUAL],
  YEC: [[/^Year-end closing (?<year>\d{4})$/, 'yearEnd']],
}

const readable = (language: Language, part: string, value: string): string => {
  if (part === 'date') return formatDate(value, language)
  if (part === 'account') return formatAccountNo(value)
  if (part === 'rate') return formatDecimal(value, 2)
  if (part === 'branch') return (names[language] as Record<string, string>)[`branch.${value}`] ?? value
  return value
}

export interface Described {
  txnCode: string
  narrative: string | null
  reversalOf?: string | null
}

/**
 * The description of a journal in the language of the reader. It is empty when it only repeats the type of the journal.
 * A reversal that already shows what it reverses keeps only its reason.
 */
export function remarkIn(language: Language, { txnCode, narrative, reversalOf }: Described): string {
  if (narrative === null || narrative === DEFAULT_REMARK.get(txnCode)) return ''
  const typed = reversalOf ? narrative.replace(`Reversal of ${reversalOf}: `, '') : narrative
  for (const [form, key] of FORMS[txnCode] ?? []) {
    const parts = form.exec(typed)
    if (parts) return translate(remarks, language, key, Object.fromEntries(Object.entries(parts.groups ?? {}).map(([part, value]) => [part, readable(language, part, value)])))
  }
  return typed
}
