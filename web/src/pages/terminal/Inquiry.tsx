import { useState, type ReactNode } from 'react'
import type { ClientFailure } from '@/data/client'
import { useRead } from '@/data/query'
import { common } from '@/i18n/common.id'
import { errorEntry, errorText } from '@/i18n/errors'
import { session } from '@/i18n/session.id'
import { useLanguage, useT, useText } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, type Message } from '@/lib/dock'
import { formatAccountNo, formatDate, formatDateTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useEntryLines } from '@/pages/journal/lines'
import { useLinear } from '@/ui/terminal/linear'
import { Field, Text } from '@/ui/terminal/parts'
import { Roll } from './Roll'
import { SessionPanel } from './SessionPanel'
import { fit, readEntry, type SessionControls } from './screens'
import { SessionLine } from './SessionLine'
import styles from './Session.module.css'

/** Every posting takes two lines: the amounts, then the text and the balance after it. */
const POSTINGS = 6
const FIRST_ROW = 9
const FIELD = 'session-search'

interface Posting {
  id: string
  first: string
  second: ReactNode
  drCr: 'D' | 'C'
  amount: string
  currency: string
  text: string
  balance: string | null
}

interface Found {
  /** Two lines about the account or the journal. */
  info: readonly [string, string]
  heads: readonly [string, string]
  postings: readonly Posting[]
  count: string
}

/** Reads the account with its statement, or one journal. Both become the same two-line postings. */
function useFound(accepted: string): { found: Found | undefined; failure: ClientFailure | undefined } {
  const t = useT(session)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const toLines = useEntryLines()
  const entry = readEntry(accepted)
  const accountNo = entry && 'accountNo' in entry ? entry.accountNo : ''
  const reference = entry && 'reference' in entry ? entry.reference : ''
  const account = useRead('accounts/{accountNo}', { accountNo }, { when: accountNo !== '' })
  const statement = useRead('accounts/{accountNo}/statement', { accountNo }, { when: accountNo !== '' })
  const journal = useRead('journals/{reference}', { reference }, { when: reference !== '' })
  const failure = account.failure ?? statement.failure ?? journal.failure

  if (account.data && statement.data) {
    const { customerName, productCode, status, ledgerBalance, availableBalance, currency } = account.data
    const postings = statement.data.lines.map((line) => ({
      id: `${line.reference}-${line.lineNo}`,
      first: formatDate(line.businessDate, language),
      second: line.reference,
      drCr: line.drCr,
      amount: line.amount,
      currency,
      text: name('txn', line.txnCode),
      balance: line.balanceAfter,
    }))
    return {
      failure,
      found: {
        info: [[customerName, name('product', productCode), word(`status.${status}`)].join(', '), t('inquiry.balances', { ledger: formatMoney(ledgerBalance, currency), available: formatMoney(availableBalance, currency), currency })],
        heads: [t('inquiry.date'), t('inquiry.reference')],
        postings: postings.reverse(),
        count: t('inquiry.count.account', { count: postings.length }),
      },
    }
  }
  if (journal.data) {
    const { txnCode, status, postedAt, channel, maker, lines } = journal.data
    const named = toLines(lines)
    return {
      failure,
      found: {
        info: [[name('txn', txnCode), formatDateTime(postedAt, language), word(`status.${status}`)].join(', '), [journal.data.reference, name('channel', channel), maker].join(', ')],
        heads: [t('inquiry.account'), t('inquiry.name')],
        postings: lines.map((line, index) => ({
          id: String(line.lineNo),
          first: line.accountNo ? formatAccountNo(line.accountNo) : `GL ${line.gl}`,
          second: named[index]!.name,
          drCr: line.drCr,
          amount: line.amount,
          currency: line.currency,
          text: name('branch', line.branch),
          balance: line.balanceAfter,
        })),
        count: t('inquiry.count.journal', { count: lines.length }),
      },
    }
  }
  return { found: undefined, failure }
}

function Postings({ found, page }: { found: Found; page: number }) {
  const t = useT(session)
  const word = useT(common)
  const linear = useLinear()
  const shown = found.postings.slice(page * POSTINGS, (page + 1) * POSTINGS)
  const side = (drCr: 'D' | 'C') => word(drCr === 'D' ? 'debit' : 'credit')
  if (linear) {
    return (
      <ul className={styles.lines}>
        {shown.map(({ id, first, second, drCr, amount, currency, text, balance }) => (
          <li key={id}>
            <span className={styles.line}>
              <span className={styles.lead}>
                <span>{first}</span>
                <span>{`${side(drCr)} ${formatMoney(amount, currency)} ${currency}`}</span>
              </span>
              <span className={styles.rest}>
                {second}, {text}
                {balance !== null && `, ${t('inquiry.balance', { amount: formatMoney(balance, currency) })}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <>
      <Text row={FIRST_ROW - 1} span={15} colour="wht">
        {found.heads[0]}
      </Text>
      <Text row={FIRST_ROW - 1} col={18} span={24} colour="wht">
        {found.heads[1]}
      </Text>
      <Text row={FIRST_ROW - 1} col={43} span={18} end colour="wht">
        {side('D')}
      </Text>
      <Text row={FIRST_ROW - 1} col={63} span={18} end colour="wht">
        {side('C')}
      </Text>
      {shown.map(({ id, first, second, drCr, amount, currency, text, balance }, index) => {
        const row = FIRST_ROW + index * 2
        return (
          <div key={id} className={styles.contents}>
            <Text row={row} span={15}>
              {first}
            </Text>
            <Text row={row} col={18} span={24}>
              {typeof second === 'string' ? fit(second, 24) : second}
            </Text>
            <Text row={row} col={drCr === 'D' ? 43 : 63} span={18} end colour="trq">
              {formatMoney(amount, currency)}
            </Text>
            <Text row={row + 1} col={18} span={34}>
              {fit(text, 34)}
            </Text>
            <Text row={row + 1} col={53} span={28} end colour="blu">
              {balance !== null && t('inquiry.balance', { amount: formatMoney(balance, currency) })}
            </Text>
          </div>
        )
      })}
    </>
  )
}

/** Looks up an account or one journal, the way tellers did it before windows: one field, then the postings. */
export function Inquiry({ entry = '', note }: SessionControls & { entry?: string; note?: Message }) {
  const t = useT(session)
  const say = useText()
  const [text, setText] = useState(entry)
  const [accepted, setAccepted] = useState(entry)
  const [wrong, setWrong] = useState(false)
  const [page, setPage] = useState(0)
  const { found, failure } = useFound(accepted)
  const symbol = failure && (failure.symbol ?? 'INTERNAL_ERROR')
  const answer = (): Message => {
    if (wrong) return { text: t('inquiry.message'), tone: 'fail' }
    if (symbol) return { text: say(errorText(symbol)), tone: 'fail', code: errorEntry(symbol).code }
    if (note && accepted === entry) return note
    if (found) return { text: found.postings.length === 0 ? t('inquiry.none') : found.count }
    return { text: t(accepted ? 'list.loading' : 'inquiry.message') }
  }
  const message = answer()
  usePageMessage(message)
  const search = () => {
    const usable = readEntry(text) !== undefined
    setWrong(!usable)
    if (usable) {
      setAccepted(text)
      setPage(0)
    } else document.getElementById(FIELD)?.focus()
  }
  return (
    <SessionPanel id="session-inquiry" code="NXINQ01" title={t('inquiry.title')} message={message} enter={t('show')} onEnter={search}>
      <SessionLine />
      <Field
        id={FIELD}
        row={4}
        width={20}
        label={t('inquiry.search')}
        maxLength={20}
        invalid={wrong || symbol !== undefined}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setWrong(false)
        }}
      />
      {found && !failure && (
        <>
          <Text row={5} heading colour="wht">
            {fit(found.info[0], 78)}
          </Text>
          <Text row={6}>{fit(found.info[1], 78)}</Text>
          <Postings found={found} page={page} />
          <Roll row={21} page={page} pages={Math.max(1, Math.ceil(found.postings.length / POSTINGS))} onPage={setPage} />
        </>
      )}
    </SessionPanel>
  )
}
