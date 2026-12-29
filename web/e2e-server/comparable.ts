/**
 * What two answers of the same bank have to share. The contract test and tools/parity/answers.mjs both use this file. Node runs it
 * as it is, therefore it imports nothing.
 */
type Row = Readonly<Record<string, unknown>>
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Cannot be equal: clocks, random identifiers, what is made from them, and the words of an adapter. That there is a value still counts. */
export const OWN = new Set(['correlationId', 'executionMode', 'durationMs', 'executionMs', 'digest', 'previousDigest', 'payloadDigest', 'adapterMessage'])
const TIME = /^\d{4}-\d{2}-\d{2}T/

/** Texts that SPEC section 4 leaves to the engine. The detail of a RISK_FLAGGED event is a rule, not a text. */
export const EXPLANATIONS = new Set(['detail', 'errorDetail', 'summary'])
const isExplanation = (row: Row, name: string): boolean => EXPLANATIONS.has(name) && row.type !== 'RISK_FLAGGED'

export function comparable(value: unknown, name = ''): unknown {
  if (Array.isArray(value)) return named(value.map((item) => comparable(item)))
  if (isRow(value)) return Object.fromEntries(Object.entries(value).filter(([key]) => !isExplanation(value, key)).map(([key, item]) => [key, comparable(item, key)]))
  return value !== null && value !== undefined && (OWN.has(name) || TIME.test(String(value))) ? '(own)' : value
}

/** What tells the rows of a list apart. The first set of fields that does is used. */
const NAMES = [
  ['reference', 'lineNo'], ['auditNo'], ['stepNo'], ['checkNo'], ['step'], ['check'], ['flagId'], ['exceptionId'], ['approvalId'], ['orderId'], ['suspenseId'], ['holdId'], ['tillId'], ['runId'], ['reconId'],
  ['vaNo'], ['billerCode'], ['merchantId'], ['businessDate', 'kind', 'branch', 'gl', 'currency'], ['gl', 'currency'], ['gl'], ['branch', 'currency'], ['currency', 'rateDate'], ['type', 'reference'], ['key'], ['bucket'],
  ['channel'], ['txnCode'], ['lineNo'], ['number'], ['accountNo'], ['cifNo'], ['reference'], ['branch'], ['currency'], ['businessDate'],
]

/** Rows by name, so that one missing row is one difference. The order is a value of its own. */
function named(rows: readonly unknown[]): unknown {
  if (rows.length === 0 || !rows.every(isRow)) return rows
  const nameOf = (row: Row, fields: readonly string[]) => fields.map((field) => String(row[field])).join('/').replaceAll('.', ',')
  const fields = NAMES.find((names) => rows.every((row) => names.every((name) => name in row)) && new Set(rows.map((row) => nameOf(row, names))).size === rows.length)
  if (!fields) return rows
  const keyed = rows.map((row) => [nameOf(row, fields), row] as const)
  return { '(order)': keyed.map(([key]) => key).join(' '), ...Object.fromEntries(keyed) }
}

/** Numbers come from sequences, and a rolled back command may leave a gap. So only their order counts. */
const NUMBERED = /\b(NX|AP|PO|SU|EX|HD|RF|BR|RC|TL)([1-9]\d*)\b|(?<="(?:auditNo|firstAuditNo|lastAuditNo)":)()(\d+)/g

export function ranked<Answers>(answers: Answers): Answers {
  const text = JSON.stringify(answers)
  const found = new Map<string, Set<number>>()
  for (const [, kind = '', number, , auditNo] of text.matchAll(NUMBERED)) found.set(kind, (found.get(kind) ?? new Set()).add(Number(number ?? auditNo)))
  const ranks = new Map([...found].map(([kind, numbers]) => [kind, [...numbers].sort((a, b) => a - b)]))
  return JSON.parse(text.replace(NUMBERED, (_, kind: string | undefined, number: string | undefined, __, auditNo: string) => `${kind ?? ''}${ranks.get(kind ?? '')!.indexOf(Number(number ?? auditNo)) + 1}`)) as Answers
}
