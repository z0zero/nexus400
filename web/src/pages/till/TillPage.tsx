import { useState } from 'react'
import type { BankClient } from '@/data/client'
import { readAll, useCollected } from '@/data/collect'
import { isOpen } from '@/data/intent'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { till as words } from '@/i18n/till.id'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import { usePageMessage } from '@/lib/dock'
import { formatTime } from '@/lib/format'
import { useKeys } from '@/lib/keys'
import { formatMoney } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { NARROW, useMedia } from '@/lib/useMedia'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Pagination } from '@/ui/Pagination'
import { Position } from '@/ui/Position'
import { OwnRequests } from '@/ui/posting/OwnRequests'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import BranchCashPage from './BranchCashPage'
import { openingDesk, useSessions, useWaitingClosing } from './desk'
import { OpenTill } from './OpenTill'
import { CASH_REQUESTS, cashBook, type CashMovement, type Till } from './rules'
import { SessionTable } from './SessionTable'
import { TillStatus } from './TillStatus'
import styles from './Till.module.css'

const ROWS = 20
const CASH_CODES = ['TIL', 'DEP', 'WDL', 'TIC', 'REV']

function BranchLink() {
  const say = useT(words)
  const { can } = useSession()
  return can('till:read') && can('report:branch') ? <LinkButton to="/till/branch">{say('branch.title')}</LinkButton> : null
}

/** Requests of this person that move cash and still wait for someone else. */
function WaitingRequests({ closing = false }: { closing?: boolean }) {
  const say = useT(words)
  return (
    <OwnRequests operations={CASH_REQUESTS}>
      <p>{say(closing ? 'waiting.closing' : 'waiting.body')}</p>
    </OwnRequests>
  )
}

/** All postings of one day, because the opening of the till can lie far behind the first page. */
const readDay = (client: BankClient, params: { maker: string; businessDate: string }, signal: AbortSignal) => readAll(client, 'journals', params, signal)

/** Every movement of the open session with the cash that was left after it. */
function CashBook({ till }: { till: Till }) {
  const say = useT(words)
  const t = useT(posting)
  const name = useNames()
  const remarkOf = useRemark()
  const narrow = useMedia(NARROW)
  const query = useCollected('cash book', { maker: till.userId, businessDate: till.businessDate }, readDay)
  const [page, setPage] = useState(0)
  const mine = (query.data ?? []).filter(({ txnCode }) => CASH_CODES.includes(txnCode))
  const book = cashBook(mine, till.expectedAmount)
  const amount = (row: CashMovement, direction: 'in' | 'out') => row.direction === direction && <Money value={row.journal.amount} currency="IDR" />
  const columns: readonly Column<CashMovement>[] = [
    { id: 'time', header: say('book.time'), slot: 'meta', width: '84px', cell: ({ journal }) => formatTime(journal.postedAt) },
    {
      id: 'type',
      header: say('book.type'),
      slot: 'primary',
      cell: ({ journal }) => (
        <>
          <strong>{name('txn', journal.txnCode)}</strong>
          {remarkOf(journal) && <span className="help"> {remarkOf(journal)}</span>}
        </>
      ),
    },
    { id: 'reference', header: t('receipt.reference'), slot: 'metaEnd', cell: ({ journal }) => <Identifier value={journal.reference} to={journal.txnCode === 'DEP' || journal.txnCode === 'WDL' ? `/till/receipt/${journal.reference}` : `/journal/${journal.reference}`} /> },
    { id: 'in', header: say('book.in'), align: 'end', slot: 'amount', cell: (row) => amount(row, 'in') },
    { id: 'out', header: say('book.out'), align: 'end', slot: 'amount', cell: (row) => row.direction === 'out' && <span>{'\u2212'}{amount(row, 'out')}</span> },
    { id: 'after', header: say('book.after'), align: 'end', slot: 'status', cell: (row) => (narrow ? <span className="nowrap">{say('book.afterIs', { amount: formatMoney(row.after, 'IDR') })}</span> : <Money value={row.after} currency="IDR" />) },
  ]
  return (
    <Section title={say('book')} note={book && say('book.count', { count: book.length })} flush={book !== undefined}>
      <Ready query={query} permission="journal:read">
        {() =>
          book ? (
            <>
              <LedgerTable caption={say('book')} columns={columns} rows={book.slice(page * ROWS, (page + 1) * ROWS)} rowKey={({ journal }) => journal.reference} rowName={({ journal }) => journal.reference} onOpen={({ journal }) => navigate(`/journal/${journal.reference}`)} />
              <Pagination page={page} size={ROWS} total={book.length} onPage={setPage} />
            </>
          ) : (
            <p>
              {say('book.incomplete')} <a href={`#/journal?period=today`}>{say('book.journal')}</a>
            </p>
          )
        }
      </Ready>
    </Section>
  )
}

function OpenSession({ till, earlier }: { till: Till; earlier: readonly Till[] }) {
  const say = useT(words)
  const { can } = useSession()
  const cash = can('cash:post')
  const closing = useWaitingClosing(till.userId) !== undefined
  usePageMessage(closing ? { text: say('closing.message'), tone: 'wait' } : { text: say(cash ? 'message.open' : 'message.openNoCash') })
  useKeys(
    cash
      ? [
          { key: 'F6', label: say('deposit.short'), run: () => navigate('/till/deposit') },
          { key: 'F8', label: say('withdrawal.short'), run: () => navigate('/till/withdrawal') },
        ]
      : [],
  )
  return (
    <Page title={say('title')} code="NXTIL01" sub={say('sub')} tools={<BranchLink />}>
      <Sheet>
        <WaitingRequests closing={closing} />
        <Section title={say('cash')} note={<><TillStatus status={till.status} /> {say('since', { time: formatTime(till.openedAt), id: till.tillId })}</>}>
          <Position
            currency="IDR"
            terms={[
              { label: say('opening'), value: till.openingAmount },
              { label: say('cashIn'), value: till.cashIn, sign: '+' },
              { label: say('cashOut'), value: till.cashOut, sign: '\u2212' },
            ]}
            total={{ label: say('expected'), value: till.expectedAmount }}
          />
        </Section>
        {cash && (
          <Section title={say('serve')} note={say('serve.note')}>
            <ButtonRow>
              <LinkButton to="/till/deposit" look={closing ? 'plain' : 'primary'}>{say('deposit.title')}</LinkButton>
              <LinkButton to="/till/withdrawal">{say('withdrawal.title')}</LinkButton>
            </ButtonRow>
          </Section>
        )}
        <CashBook till={till} />
        {!closing && (
          <Section title={say('finish')}>
            <div className={styles.stack}>
              <p>{say('finish.body')}</p>
              <LinkButton to="/till/close">{say('close.title')}</LinkButton>
            </div>
          </Section>
        )}
        {earlier.length > 0 && <SessionTable title={say('earlier')} sessions={earlier} />}
      </Sheet>
    </Page>
  )
}

function MyTill() {
  const say = useT(words)
  const { user } = useSession()
  const sessions = useSessions()
  const opening = useStore(openingDesk(user?.userId ?? '').intent)
  const items = sessions.data?.items ?? []
  const open = items.find(({ status }) => status === 'OPEN')
  const earlier = items.filter(({ status }) => status === 'CLOSED').toReversed()
  if (!sessions.data) {
    return (
      <Page title={say('title')} code="NXTIL01">
        <Sheet>
          <Ready query={sessions} permission="till:operate">
            {() => null}
          </Ready>
        </Sheet>
      </Page>
    )
  }
  // A till whose opening got no answer can be open already. The outcome has to be found out all the same.
  if (open && !isOpen(opening)) return <OpenSession key={open.tillId} till={open} earlier={earlier} />
  return (
    <OpenTill
      again={earlier.length > 0}
      tools={<BranchLink />}
      before={<WaitingRequests />}
      after={
        earlier.length > 0 && (
          <Sheet>
            <SessionTable title={say('earlier')} sessions={earlier} />
          </Sheet>
        )
      }
    />
  )
}

/** Whoever works a till starts at the own one. Finance and audit only read, so they start at the branch. */
export default function TillPage() {
  const { can } = useSession()
  return can('till:operate') ? <MyTill /> : <BranchCashPage />
}
