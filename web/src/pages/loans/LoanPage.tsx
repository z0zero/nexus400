import { useCallback, useState, type ReactNode } from 'react'
import type { PageProps } from '@/app/area'
import type { Account, Schemas } from '@/data/contract'
import { isOpen, type IntentPhase } from '@/data/intent'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useAsSent } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { add, formatDecimal, formatMoney, formatMoneyWithSymbol, isZero, subtract } from '@/lib/money'
import { useStore } from '@/lib/store'
import { JournalTable } from '@/pages/journal/JournalTable'
import { Button, LinkButton } from '@/ui/Button'
import { StackedBar } from '@/ui/charts/StackedBar'
import { seriesColour } from '@/ui/charts/series'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Position } from '@/ui/Position'
import { openApproval, openJournal, useDesk } from '@/ui/posting/useWork'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { Statement } from '@/ui/Statement'
import { CollectDialog } from './CollectDialog'
import { payoffDesk, repaymentDesk, type CollectingDesk } from './desk'
import { LoanState } from './LoanState'
import { accrualBasis, dueInstalments, payoffLines, planOf, repaymentLines, type Collection, type Instalment, type LoanDetail, type PayoffQuote } from './rules'
import { ScheduleTable, type ScheduleRow } from './ScheduleTable'
import styles from './Loans.module.css'

const percent = (rate: string) => formatDecimal(rate, 0)

function DueNow({ loan, due }: { loan: LoanDetail; due: readonly Collection[] }) {
  const t = useT(loans)
  const language = useLanguage()
  const idr = (value: string) => formatMoney(value, 'IDR')
  if (due.length === 0) {
    const next = loan.instalments.find(({ status }) => status === 'SCHEDULED')
    return (
      <Section title={t('due')} note={t('due.count', { count: 0 })}>
        <div className={styles.stack}>
          <p>{t('due.none')}</p>
          {next && <p>{t('due.next', { number: next.number, amount: formatMoneyWithSymbol(add(next.principal, next.interest), 'IDR'), date: formatDate(next.dueDate, language) })}</p>}
        </div>
      </Section>
    )
  }
  const columns: readonly Column<Collection>[] = [
    { id: 'number', header: t('due.col.number'), slot: 'primary', cell: ({ number }) => `${t('due.col.number')} ${number}` },
    { id: 'date', header: t('due.col.date'), slot: 'meta', cell: ({ dueDate }) => <span className="nowrap">{formatDate(dueDate, language)}</span> },
    { id: 'principal', header: t('due.col.principal'), align: 'end', cell: ({ principal }) => idr(principal) },
    { id: 'interest', header: t('due.col.interest'), align: 'end', cell: ({ interest }) => idr(interest) },
    { id: 'penalty', header: t('due.col.penalty'), align: 'end', cell: ({ penalty }) => idr(penalty) },
    { id: 'total', header: t('due.col.total'), align: 'end', slot: 'amount', cell: ({ total }) => <strong>{idr(total)}</strong> },
  ]
  return (
    <Section title={t('due')} note={t('due.count', { count: due.length })} flush>
      <LedgerTable caption={t('due')} columns={columns} rows={due} rowKey={({ number }) => String(number)} rowName={({ number }) => `${t('due.col.number')} ${number}`} />
      <div className={styles.explain}>
        <h3>{t('due.penalty')}</h3>
        {due.map(({ number, principal, interest, days, penalty }) => (
          <p key={number}>
            {days === 0
              ? t('calc.penalty.zero', { number, rate: percent(loan.penaltyRate) })
              : t('calc.penalty', { number, base: idr(add(principal, interest)), rate: percent(loan.penaltyRate), days, result: idr(penalty) })}
          </p>
        ))}
        <p className="help">{t('due.order')}</p>
      </div>
    </Section>
  )
}

function Payoff({ loan, quote, due, action }: { loan: LoanDetail; quote: PayoffQuote; due: readonly Collection[]; action?: ReactNode }) {
  const t = useT(loans)
  const language = useLanguage()
  const basis = accrualBasis(loan, quote.businessDate)
  return (
    <Section title={t('payoff')} note={t('payoff.note', { date: formatDate(quote.businessDate, language) })} actions={action} flush>
      <Statement
        caption={t('payoff.col.part')}
        header={t('payoff.col.amount')}
        currency="IDR"
        rows={[
          { id: 'principal', label: t('payoff.principal'), detail: t('payoff.principal.basis'), value: quote.principal },
          { id: 'interestDue', label: t('payoff.interestDue'), detail: due.length > 0 ? t('payoff.interestDue.basis', { count: due.length }) : t('payoff.interestDue.none'), value: quote.interestDue },
          {
            id: 'accrued',
            label: t('payoff.accrued'),
            detail: t('payoff.accrued.basis', { base: formatMoney(basis.principal, 'IDR'), rate: percent(loan.rate), days: basis.days, date: formatDate(basis.from, language) }),
            value: quote.accruedInterest,
          },
          { id: 'penalty', label: t('payoff.penalty'), detail: isZero(quote.penalty) ? t('payoff.penalty.none') : t('payoff.penalty.basis'), value: quote.penalty },
        ]}
        total={{ label: t('payoff.total'), value: quote.total }}
      />
    </Section>
  )
}

const STATES = ['PAID', 'DUE', 'SCHEDULED', 'CANCELLED'] as const satisfies readonly Schemas['InstalmentStatus'][]
const COLOUR = { PAID: seriesColour(3), DUE: seriesColour(2), SCHEDULED: seriesColour(1), CANCELLED: 'var(--neutral)' }

function Schedule({ loan }: { loan: LoanDetail }) {
  const t = useT(loans)
  const { instalments } = loan
  const plan = planOf(loan)
  const totalOf = (rows: readonly Instalment[]) => add(...rows.map(({ principal, interest }) => add(principal, interest)))
  const rows: ScheduleRow[] = plan.instalments.map((row, index) => ({ ...row, actual: instalments[index] }))
  return (
    <Section title={t('schedule')} note={t('schedule.progress', { paid: instalments.filter(({ status }) => status === 'PAID').length, total: instalments.length })} flush>
      <div className={styles.bar}>
        <StackedBar label={t('schedule.parts')} currency="IDR" parts={STATES.map((status) => ({ id: status, label: t(`part.${status}`), value: totalOf(instalments.filter((row) => row.status === status)), colour: COLOUR[status] }))} />
      </div>
      <ScheduleTable rows={rows} />
    </Section>
  )
}

function Terms({ loan }: { loan: LoanDetail }) {
  const t = useT(loans)
  const name = useNames()
  const language = useLanguage()
  const { can } = useSession()
  return (
    <Section title={t('terms')}>
      <Facts
        items={[
          { label: t('terms.product'), value: name('product', loan.productCode) },
          { label: t('terms.payment'), value: <Money value={loan.payment} currency="IDR" /> },
          { label: t('terms.rate'), value: t('terms.rate.value', { rate: percent(loan.rate) }) },
          { label: t('terms.penalty'), value: t('terms.penalty.value', { rate: percent(loan.penaltyRate) }) },
          { label: t('terms.start'), value: formatDate(loan.startDate, language) },
          { label: t('terms.term'), value: t('terms.term.value', { count: loan.termMonths }) },
          { label: t('terms.settlement'), value: <Identifier value={loan.settlementAccountNo} /> },
          { label: t('terms.customer'), value: <Identifier value={loan.cifNo} to={can('cif:read') ? `/customers/${loan.cifNo}` : undefined} /> },
        ]}
      />
    </Section>
  )
}

const LISTED = 8

function Journals({ accountNo }: { accountNo: string }) {
  const t = useT(loans)
  const { data } = useRead('journals', { accountNo, size: LISTED })
  if (!data) return null
  return (
    <Section title={t('journals')} note={t('journals.note', { count: data.total })} actions={data.total > LISTED && <LinkButton to={`/journal?account=${accountNo}`}>{t('journals.all')}</LinkButton>} flush>
      <JournalTable rows={data.items} />
    </Section>
  )
}

/** After a reload the dialog is gone but its request may have posted, and the loan can already look different because of it. */
function OpenOutcome({ desk }: { desk: CollectingDesk }) {
  const { intent } = useDesk(desk)
  const settle = (phase: IntentPhase) => {
    if (phase.at !== 'DONE') return
    if (phase.result.approvalId && !phase.result.reference) openApproval(phase.result.approvalId)
    else openJournal(phase.result)
  }
  return intent.phase.at === 'UNKNOWN' ? <IntentOutcome intent={intent} onSettled={settle} /> : null
}

interface CollectingProps {
  desk: CollectingDesk
  loan: LoanDetail
  onClose: () => void
}

/** The oldest unpaid instalment. While its outcome is open the dialog stays with it, although the loan may show the next one by now. */
function Repayment({ desk, loan: now, onClose }: CollectingProps) {
  const t = useT(loans)
  const loan = useAsSent(now, isOpen(useStore(desk.intent)))
  const oldest = loan.payoffQuote ? dueInstalments(loan, loan.payoffQuote.businessDate)[0] : undefined
  const lines = useCallback((account: Account) => (oldest ? repaymentLines(account, loan, oldest) : []), [oldest, loan])
  if (!oldest) return null
  return <CollectDialog operation="LOAN_REPAY" desk={desk} loan={loan} title={t('repay.title', { number: oldest.number })} submit={t('repay.send')} amount={oldest.total} linesFrom={lines} onClose={onClose} />
}

function FullPayoff({ desk, loan: now, onClose }: CollectingProps) {
  const t = useT(loans)
  const loan = useAsSent(now, isOpen(useStore(desk.intent)))
  const quote = loan.payoffQuote
  const lines = useCallback((account: Account) => (quote ? payoffLines(account, loan, quote) : []), [quote, loan])
  if (!quote) return null
  return <CollectDialog operation="LOAN_PAYOFF" desk={desk} loan={loan} title={t('payoff.title', { number: formatAccountNo(loan.accountNo) })} submit={t('payoff.send')} amount={quote.total} linesFrom={lines} note={t('payoff.effect')} onClose={onClose} />
}

function LoanSheet({ loan }: { loan: LoanDetail }) {
  const t = useT(loans)
  const language = useLanguage()
  const { can, user } = useSession()
  const own = `${user?.userId}.${loan.accountNo}`
  const quote = loan.payoffQuote
  const due = quote ? dueInstalments(loan, quote.businessDate) : []
  const oldest = due[0]
  const next = loan.instalments.find(({ status }) => status === 'SCHEDULED')
  const mayCollect = can('loan:repay')
  const [open, setOpen] = useState<'repay' | 'payoff'>()

  usePageMessage(
    !quote
      ? { text: t('loan.message.paidOff'), tone: 'ok' }
      : oldest
        ? { text: t('loan.message.due', { number: oldest.number, amount: formatMoneyWithSymbol(oldest.total, 'IDR') }), tone: 'fail' }
        : next && { text: t('loan.message.current', { number: next.number, date: formatDate(next.dueDate, language) }) },
  )
  usePrimaryAction(oldest && mayCollect ? { label: t('repay', { number: oldest.number }), run: () => setOpen('repay') } : undefined)

  return (
    <Page title={t('loan', { number: formatAccountNo(loan.accountNo) })} code="NXLON03" sub={loan.customerName}>
      {open !== 'repay' && <OpenOutcome desk={repaymentDesk(own)} />}
      {open !== 'payoff' && <OpenOutcome desk={payoffDesk(own)} />}
      <Sheet>
        <Section title={t('position')} note={<LoanState loan={loan} businessDate={quote?.businessDate ?? loan.startDate} />}>
          <Position
            currency="IDR"
            terms={[
              { label: t('position.principal'), value: loan.principal },
              { label: t('position.repaid'), value: subtract(loan.principal, loan.outstanding), sign: '\u2212' },
            ]}
            total={{ label: t('position.outstanding'), value: loan.outstanding }}
          />
        </Section>
        {quote && <DueNow loan={loan} due={due} />}
        {quote && <Payoff loan={loan} quote={quote} due={due} action={mayCollect ? <Button onClick={() => setOpen('payoff')}>{t('payoff.action')}</Button> : <p className="help">{t('who.repay')}</p>} />}
        <Schedule loan={loan} />
        <Terms loan={loan} />
        {can('journal:read') && <Journals accountNo={loan.accountNo} />}
      </Sheet>
      {open === 'repay' && <Repayment desk={repaymentDesk(own)} loan={loan} onClose={() => setOpen(undefined)} />}
      {open === 'payoff' && <FullPayoff desk={payoffDesk(own)} loan={loan} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}

export default function LoanPage({ params: { accountNo = '' } }: PageProps) {
  const t = useT(loans)
  const query = useRead('loans/{accountNo}', { accountNo })
  if (query.data) return <LoanSheet key={accountNo} loan={query.data} />
  return (
    <Page title={t('loan', { number: formatAccountNo(accountNo) })} code="NXLON03">
      <Sheet>
        <Ready
          query={query}
          permission="loan:read"
          missing={
            <EmptyState title={t('loan.missing', { number: formatAccountNo(accountNo) })} action={<LinkButton to="/loans">{t('loan.back')}</LinkButton>}>
              {t('loan.missingBody')}
            </EmptyState>
          }
        >
          {() => null}
        </Ready>
      </Sheet>
    </Page>
  )
}
