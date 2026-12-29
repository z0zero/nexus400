import type { NormalisedState } from '@/engine'
import type { Outcome } from './compare'

/** The parts of a normalised document, as the page shows them. */
export const PARTS = ['steps', 'journals', 'balances', 'ledger', 'products', 'batches', 'open'] as const
export type Part = (typeof PARTS)[number]

/** How a value is written. The comparison itself never depends on this. */
export type Value =
  | { kind: 'money'; amount: string; currency: string; side?: 'D' | 'C' }
  | { kind: 'answer'; answer: Omit<NormalisedState['steps'][number], 'id'> }
  | { kind: 'batchStep'; status: string; items: number; journals: number }
  | { kind: 'code' | 'date' | 'rate' | 'item' | 'text'; text: string }

export interface Cell {
  /** Names the same place in both documents. */
  key: string
  /** Cells of one group stand under one heading, for example the lines of a journal. */
  group?: string
  /** What the value belongs to: a step, an account, a general ledger account, a batch run or a list. */
  subject: { kind: 'step' | 'account' | 'gl' | 'journal' | 'batch' | 'list' | 'day'; id: string }
  field: string
  /** Branch and currency of a ledger position. */
  place?: { branch: string; currency?: string }
  value: Value
}

const money = (amount: string, currency: string, side?: 'D' | 'C'): Value => ({ kind: 'money', amount, currency, side })
const text = (kind: 'code' | 'date' | 'rate' | 'item' | 'text', value: string): Value => ({ kind, text: value })

const stepsOf = ({ steps }: Outcome): Cell[] =>
  steps.map(({ id, ...answer }) => ({ key: id, subject: { kind: 'step', id }, field: 'answer', value: { kind: 'answer', answer } }))

function journalsOf({ journals }: Outcome): Cell[] {
  return journals.flatMap(({ label, lines, ...head }) => {
    const about = [head.txnCode, head.businessDate, head.originBranch, head.reversalOf ?? ''].join('|')
    const group = `${label}|${about}`
    return [
      ...(head.narrative === null ? [] : [{ key: `${label}.narrative`, group, subject: { kind: 'journal', id: label }, field: 'narrative', value: text('text', head.narrative) } satisfies Cell]),
      ...lines.map(({ branch, gl, accountNo, currency, drCr, amount }, index): Cell => ({
        key: `${label}[${index}]`,
        group,
        subject: accountNo ? { kind: 'account', id: accountNo } : { kind: 'gl', id: gl },
        field: 'line',
        place: { branch, currency },
        value: money(amount, currency, drCr),
      })),
    ]
  })
}

/** The balance of every account, and the rest only where it says something beyond the balance. */
function balancesOf({ accounts }: Outcome): Cell[] {
  return accounts.flatMap(({ accountNo, currency, ledger, available, status, restriction, accruedInterest, accruedPosted }) => {
    const cell = (field: string, value: Value): Cell => ({ key: `${accountNo}.${field}`, subject: { kind: 'account', id: accountNo }, field, value })
    return [
      cell('ledger', money(ledger, currency)),
      ...(available === ledger ? [] : [cell('available', money(available, currency))]),
      ...(status === 'ACTIVE' ? [] : [cell('status', text('code', status))]),
      ...(restriction === 'NONE' ? [] : [cell('restriction', text('code', restriction))]),
      ...(/[1-9]/.test(accruedInterest) ? [cell('accruedInterest', money(accruedInterest, currency))] : []),
      ...(/[1-9]/.test(accruedPosted) ? [cell('accruedPosted', money(accruedPosted, currency))] : []),
    ]
  })
}

/** Credit balances are negative in the document. A bank writes the side instead. */
function ledgerOf({ gl }: Outcome): Cell[] {
  return Object.entries(gl).map(([key, amount]) => {
    const [branch = '', code = '', currency = ''] = key.split('/')
    const zero = !/[1-9]/.test(amount)
    return { key, subject: { kind: 'gl', id: code }, field: 'position', place: { branch, currency }, value: money(amount.replace('-', ''), currency, zero ? undefined : amount.startsWith('-') ? 'C' : 'D') }
  })
}

function productsOf({ termDeposits, loans }: Outcome): Cell[] {
  return [
    ...termDeposits.flatMap(({ accountNo, status, principal, rate, startDate, maturityDate, instruction }) => {
      const cell = (field: string, value: Value): Cell => ({ key: `${accountNo}.${field}`, group: `deposit|${accountNo}`, subject: { kind: 'account', id: accountNo }, field, value })
      return [
        cell('status', text('code', status)),
        cell('principal', money(principal, 'IDR')),
        cell('rate', text('rate', rate)),
        cell('startDate', text('date', startDate)),
        cell('maturityDate', text('date', maturityDate)),
        cell('instruction', text('code', instruction)),
      ]
    }),
    ...loans.flatMap(({ accountNo, status, payment, instalments }) => {
      const cell = (field: string, value: Value, key = field): Cell => ({ key: `${accountNo}.${key}`, group: `loan|${accountNo}`, subject: { kind: 'account', id: accountNo }, field, value })
      return [cell('status', text('code', status)), cell('payment', money(payment, 'IDR')), ...instalments.map((item) => cell('instalment', text('item', item), `instalments.${item.split(':')[0]}`))]
    }),
  ]
}

function batchesOf({ batches }: Outcome): Cell[] {
  return batches.flatMap(({ kind, businessDate, status, attempts, steps }) => {
    const run = `${kind}|${businessDate}`
    const cell = (field: string, value: Value): Cell => ({ key: `${run}.${field}`, group: `batch|${run}`, subject: { kind: 'batch', id: kind }, field, value })
    return [
      cell('status', text('code', status)),
      cell('attempts', text('item', String(attempts))),
      ...steps.map((step) => {
        const [name = '', state = '', items, journals] = step.split(':')
        return cell(name, { kind: 'batchStep', status: state, items: Number(items), journals: Number(journals) })
      }),
    ]
  })
}

function openOf({ openItems, day }: Outcome): Cell[] {
  const cell = (list: string, index: number, item: string): Cell => ({ key: `${list}[${index}]`, subject: { kind: 'list', id: list }, field: 'item', value: text('item', item) })
  return [
    { key: 'day.businessDate', subject: { kind: 'day', id: 'day' }, field: 'businessDate', value: text('date', day.businessDate) },
    { key: 'day.state', subject: { kind: 'day', id: 'day' }, field: 'state', value: text('code', day.state) },
    ...Object.entries(openItems).flatMap(([list, items]) => items.map((item, index) => cell(list, index, item))),
  ]
}

const CELLS: Readonly<Record<Part, (outcome: Outcome) => Cell[]>> = { steps: stepsOf, journals: journalsOf, balances: balancesOf, ledger: ledgerOf, products: productsOf, batches: batchesOf, open: openOf }

export interface Row extends Omit<Cell, 'value'> {
  expected: Value | undefined
  actual: Value | undefined
  differs: boolean
}

/** Every place of one part with both values. Without an actual document only the expected values stand there. */
export function rowsOf(part: Part, expected: Outcome, actual: Outcome | undefined): Row[] {
  const left = CELLS[part](expected)
  const right = new Map((actual ? CELLS[part](actual) : []).map((cell) => [cell.key, cell]))
  const known = new Set(left.map(({ key }) => key))
  const extra = [...right.values()].filter(({ key }) => !known.has(key))
  return [...left, ...extra].map(({ value, ...cell }) => {
    const wanted = known.has(cell.key) ? value : undefined
    const other = right.get(cell.key)
    const same = JSON.stringify([wanted, cell.subject, cell.group, cell.place]) === JSON.stringify([other?.value, other?.subject, other?.group, other?.place])
    return { ...cell, expected: wanted, actual: other?.value, differs: actual !== undefined && !same }
  })
}
