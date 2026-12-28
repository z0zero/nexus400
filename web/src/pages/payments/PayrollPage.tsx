import { useRef, useState, type ChangeEvent } from 'react'
import { readFresh, type QueryState } from '@/data/query'
import type { Account } from '@/data/contract'
import { useSession } from '@/data/session'
import { useT, useText, type TextRef } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { digitsOnly, formatAccountNo } from '@/lib/format'
import { add, compare, formatDecimal, formatMoneyWithSymbol, isZero, subtract, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Button } from '@/ui/Button'
import { cx } from '@/ui/cx'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { describedBy, FieldRow, TextInput } from '@/ui/Field'
import field from '@/ui/Field.module.css'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { Pagination } from '@/ui/Pagination'
import { accountProblem, fundsProblem, amountProblem, messageOf, problemsOf, rupiah } from '@/ui/posting/checks'
import { useEntries } from '@/ui/posting/useEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { PolicyNote, WorkPage } from '@/ui/posting/WorkPage'
import { useRowText } from '@/ui/rowText'
import { StatusWord } from '@/ui/StatusWord'
import { useAccount } from '@/ui/useAccountOptions'
import { payrollDesk } from './desks'
import { checkLines, EMPTY_PAYROLL, MAX_LINES, parsePayroll, payrollFee, totalOf, useAccounts, type CheckedLine, type PayrollDraft } from './payroll'
import { payrollLines } from './postings'
import styles from './Payments.module.css'

const FORM = 'payroll'
const ROWS = 10
const LARGEST_FILE = 512 * 1024
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')
const count = (value: number) => formatDecimal(String(value), 0)

/** One problem for the whole list, naming the first line, so that the summary stays readable with 500 lines. */
function listProblem(lines: readonly CheckedLine[]): TextRef | undefined {
  if (lines.length === 0) return words.ref('error.lines.empty')
  if (lines.length > MAX_LINES) return messageOf(words, 'error.lines.many', { count: count(lines.length), max: count(MAX_LINES) })
  const wrong = lines.filter(({ problem }) => problem)
  return wrong[0] && messageOf(words, 'error.lines', { count: wrong.length, line: wrong[0].no })
}

/** On a small screen the column title is gone, so the number says what it counts. */
function LineNo({ no }: { no: number }) {
  const t = useT(words)
  return useRowText() ? t('line.name', { line: no }) : no
}

/** Every line with the account holder the bank found, and what is wrong with it. */
function LineTable({ lines, onOpen }: { lines: readonly CheckedLine[]; onOpen: (line: CheckedLine) => void }) {
  const t = useT(words)
  const text = useText()
  const [wanted, setPage] = useState(0)
  const page = Math.min(wanted, Math.max(0, Math.ceil(lines.length / ROWS) - 1))
  const columns: readonly Column<CheckedLine>[] = [
    { id: 'no', header: t('line'), slot: 'meta', width: '56px', cell: ({ no }) => <LineNo no={no} /> },
    {
      id: 'employee',
      header: t('line.employee'),
      slot: 'primary',
      cell: ({ account, accountNo }) => (
        <>
          <strong>{account?.customerName ?? t('line.nobody')}</strong> <span className="mono nowrap help">{formatAccountNo(accountNo)}</span>
        </>
      ),
    },
    { id: 'amount', header: `${t('line.amount')}, IDR`, align: 'end', slot: 'amount', cell: ({ amount, amountText }) => (amount ? <Money value={amount} currency="IDR" /> : amountText) },
    {
      id: 'check',
      header: t('line.check'),
      slot: 'status',
      width: '40%',
      cell: ({ waiting, problem, hint }) => (waiting ? t('line.reading') : problem ? <StatusWord code="FAIL" word={text(problem)} /> : hint ? <StatusWord code="PENDING" word={text(hint)} /> : <StatusWord code="PASS" word={t('line.good')} />),
    },
  ]
  return (
    <>
      <LedgerTable caption={t('lines.checked')} columns={columns} rows={lines.slice(page * ROWS, (page + 1) * ROWS)} rowKey={({ no }) => String(no)} rowName={({ no }) => t('line.name', { line: no })} onOpen={onOpen} />
      <Pagination page={page} size={ROWS} total={lines.length} onPage={setPage} />
    </>
  )
}

/** Puts the cursor on one line of the list, where its problem can be corrected. */
function selectLine(no: number): void {
  const box = document.getElementById(`${FORM}-lines`) as HTMLTextAreaElement | null
  if (!box) return
  const before = box.value.split('\n').slice(0, no - 1)
  const start = before.join('\n').length + (before.length > 0 ? 1 : 0)
  const end = box.value.indexOf('\n', start)
  box.focus()
  box.setSelectionRange(start, end < 0 ? box.value.length : end)
  box.scrollTop = (box.scrollHeight / Math.max(1, box.value.split('\n').length)) * Math.max(0, no - 3)
}

/** Pay a whole staff in one journal: all lines or none, always with a second person. */
export default function PayrollPage() {
  const t = useT(words)
  const p = useT(posting)
  const toEntries = useEntries()
  const { user } = useSession()
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ name: string; tooLarge: boolean }>()
  const work = useWork({
    desk: payrollDesk(user?.userId ?? ''),
    empty: EMPTY_PAYROLL,
    operation: 'PAYROLL_BATCH',
    tidy: (draft) => ({ ...draft, control: tidyAmount(draft.control, 'IDR') }),
    payload: (draft) => ({ fromAccountNo: digitsOnly(draft.from), batchName: draft.batch.trim(), lines: parsePayroll(draft.lines).map(({ accountNo, amount }) => ({ accountNo, amount: amount ?? '0.00' })) }),
    async check(draft, client) {
      const lines = parsePayroll(draft.lines)
      const numbers = [...new Set([digitsOnly(draft.from), ...lines.map(({ accountNo }) => accountNo)])].filter((accountNo) => accountNo.length === 12)
      const accounts = new Map(await Promise.all(numbers.slice(0, MAX_LINES + 1).map(async (accountNo) => [accountNo, await readFresh(client, 'accounts/{accountNo}', { accountNo })] as const)))
      const from = accounts.get(digitsOnly(draft.from))
      const found = (accountNo: string): QueryState<Account> => ({ data: accounts.get(accountNo), failure: undefined, fetching: false })
      const [total, control] = [totalOf(lines), rupiah(draft.control)]
      return problemsOf([
        ['from', accountProblem(draft.from, from, 'DEBIT')],
        ['batch', draft.batch.trim() ? undefined : words.ref('error.batch')],
        ['control', amountProblem(draft.control)],
        ['lines', listProblem(checkLines(lines, draft.from, found))],
        ['control', control && lines.length > 0 && compare(control, total) !== 0 ? messageOf(words, 'error.control', { total: rp(total), control: rp(control) }) : undefined],
        ['from', fundsProblem(from, total, payrollFee(lines.length))],
      ])
    },
    onPosted: ({ reference }) => navigate(`/payments/receipt/${reference ?? ''}`), // the policy always asks for approval, so this is only a safeguard
  })
  const { draft, errorOf, readOnly, change } = work
  const { data: from } = useAccount(draft.from)
  const parsed = parsePayroll(draft.lines)
  const find = useAccounts(parsed.slice(0, MAX_LINES).map(({ accountNo }) => accountNo))
  const lines = checkLines(parsed.slice(0, MAX_LINES), draft.from, find)
  const wrong = lines.filter(({ problem }) => problem).length
  const reading = lines.some(({ waiting }) => waiting)
  const total = totalOf(parsed)
  const fee = payrollFee(parsed.length)
  const control = rupiah(draft.control)
  const difference = control && subtract(total, control)
  const policy = usePolicy('PAYROLL_BATCH', total)
  const ready = from?.currency === 'IDR' && lines.length > 0 && lines.length === parsed.length && lines.every(({ account, amount, problem }) => account && amount && !problem)
  const credits = lines.flatMap(({ account, amount }) => (account && amount ? [{ to: account, amount }] : []))
  const entries = <Entries title={p('entries')} currency="IDR" lines={ready && from ? toEntries(payrollLines(from, credits, fee)) : []} waiting={t('payroll.waiting')} />
  const controlOf = (name: keyof PayrollDraft) => ({ id: `${FORM}-${name}`, invalid: errorOf(name) !== undefined, readOnly })
  const row = (name: keyof PayrollDraft) => ({ id: `${FORM}-${name}`, error: errorOf(name) })
  const load = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const chosen = input.files?.[0]
    if (!chosen) return
    const tooLarge = chosen.size > LARGEST_FILE
    setFile({ name: chosen.name, tooLarge })
    if (!tooLarge) change({ lines: (await chosen.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd() })
    input.value = '' // the same file can be corrected and loaded again
  }
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('payroll.title')}
      code="NXPAY06"
      sub={t('payroll.sub')}
      back="/payments"
      reviewLabel={t('payroll.review')}
      review={{
        title: t('payroll.review.title'),
        post: p('submit'),
        policy,
        facts: [
          { label: p('from'), value: `${from?.customerName ?? ''}, ${formatAccountNo(from?.accountNo ?? '')}` },
          { label: t('payroll.batch'), value: draft.batch.trim() },
          { label: t('payroll.lines'), value: count(lines.length) },
          { label: t('payroll.sum'), value: <strong>{rp(total)}</strong> },
          { label: p('fee'), value: rp(fee) },
          { label: t('total'), value: rp(add(total, fee)) },
        ],
        children: entries,
      }}
      aside={
        <>
          <div className={styles.block}>
            <h2 className={styles.blockHead}>{t('payroll.compare')}</h2>
            <Facts
              layout="pairs"
              items={[
                { label: t('payroll.lines'), value: count(parsed.length) },
                { label: t('payroll.sum'), value: <strong data-payroll-total>{rp(total)}</strong> },
                { label: t('payroll.control'), value: control ? rp(control) : t('payroll.control.none') },
                difference !== undefined && parsed.length > 0 && { label: t('payroll.difference'), value: <StatusWord code={isZero(difference) ? 'PASS' : 'FAIL'} word={rp(difference)} /> },
                { label: t('payroll.fee', { count: count(parsed.length) }), value: rp(fee) },
                { label: t('total'), value: rp(add(total, fee)) },
                from && compare(from.availableBalance, add(total, fee)) >= 0 && { label: p('availableAfter'), value: rp(subtract(from.availableBalance, add(total, fee))) },
              ]}
            />
          </div>
          {lines.length > 0 && (
            <div>
              <p className={cx(styles.verdict, wrong > 0 && styles.wrong)} role="status">
                {reading ? t('line.reading') : wrong > 0 ? t('lines.wrong', { count: count(wrong), total: count(lines.length) }) : t('lines.good', { count: count(lines.length) })}
              </p>
              <LineTable lines={lines} onOpen={({ no }) => selectLine(no)} />
            </div>
          )}
          <PolicyNote policy={policy} />
          {ready && entries}
        </>
      }
    >
      <FieldRow {...row('from')} label={p('from')} hint={<AccountEcho text={draft.from} />}>
        <AccountCombobox {...controlOf('from')} hinted label={p('from')} value={draft.from} onChange={(next) => change({ from: next })} />
      </FieldRow>
      <FieldRow {...row('batch')} label={t('payroll.batch')} hint={t('payroll.batch.hint')}>
        <TextInput {...controlOf('batch')} hinted maxLength={140} value={draft.batch} onChange={(event) => change({ batch: event.target.value })} />
      </FieldRow>
      <FieldRow {...row('control')} label={`${t('payroll.control')}, IDR`} hint={errorOf('control') ? undefined : draft.control ? <AmountEcho text={draft.control} currency="IDR" /> : t('payroll.control.hint')}>
        <MoneyInput {...controlOf('control')} hinted={!errorOf('control')} currency="IDR" value={draft.control} onChange={(next) => change({ control: next })} />
      </FieldRow>
      <FieldRow {...row('lines')} label={t('payroll.list')} hint={t('payroll.list.hint')}>
        <textarea
          id={`${FORM}-lines`}
          className={cx(field.input, field.mono, styles.lines)}
          rows={8}
          wrap="off"
          spellCheck={false}
          autoComplete="off"
          readOnly={readOnly}
          aria-invalid={errorOf('lines') !== undefined || undefined}
          aria-describedby={describedBy({ id: `${FORM}-lines`, invalid: errorOf('lines') !== undefined, hinted: true })}
          value={draft.lines}
          onChange={(event) => change({ lines: event.target.value })}
        />
        {!readOnly && (
          <div className={styles.fileRow}>
            <input ref={picker} type="file" hidden accept=".csv,.txt,text/csv,text/plain" onChange={(event) => void load(event)} />
            <Button onClick={() => picker.current?.click()}>{t('payroll.file')}</Button>
            <span className="help" role="status">
              {file && t(file.tooLarge ? 'payroll.file.large' : 'payroll.file.loaded', { name: file.name })}
            </span>
          </div>
        )}
      </FieldRow>
    </WorkPage>
  )
}
