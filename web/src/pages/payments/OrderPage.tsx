import type { PageProps } from '@/app/area'
import { approverRolesOf, railOf } from '@/data/catalog'
import type { ApprovalDetail, JournalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { useRoleList } from '@/i18n/useRoleList'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatDate, formatTime } from '@/lib/format'
import { add, formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { JournalEntries } from '@/pages/journal/lines'
import { AccountName } from '@/ui/AccountName'
import { ActAs } from '@/ui/ActAs'
import { Button } from '@/ui/Button'
import { Choice } from '@/ui/Choice'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { problemsOf } from '@/ui/posting/checks'
import { PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { textOf } from '@/ui/posting/payload'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { isIdle, useWaiting } from '@/ui/posting/waiting'
import { WorkPage } from '@/ui/posting/WorkPage'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Timeline, type TimelineEvent } from '@/ui/Timeline'
import { useAccount } from '@/ui/useAccountOptions'
import { orderDesk } from './desks'
import { usePerson, WaitingRequest } from './people'
import { returnedLines, settlementLines } from './postings'
import { isUnresolved, type PaymentOrder } from './rules'
import { useOrder } from './useListed'
import styles from './Payments.module.css'

const CODE = 'NXPAY08'
const FORM = 'order-resolve'
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')
const TONE = { SETTLED: 'ok', REJECTED: 'fail', SENT: 'wait', IN_DOUBT: 'unknown' } as const

/** Where the money is now, in one line. */
function useOrderMessage({ status, amount, fee }: PaymentOrder): Message {
  const t = useT(words)
  return { text: t(`order.message.${status}`, { amount: rp(amount), total: rp(add(amount, fee)) }), tone: TONE[status] }
}

function useCourse(order: PaymentOrder, settlement: JournalDetail | undefined): readonly TimelineEvent[] {
  const t = useT(words)
  const person = usePerson()
  const { status, rail, reference, settlementReference, createdAt, resolvedAt, maker } = order
  const railName = railOf(rail)?.name ?? rail
  const sent: TimelineEvent = {
    id: 'sent',
    time: formatTime(createdAt),
    title: t('course.sent', { rail: railName }),
    detail: (
      <>
        {person(maker)}, <Identifier value={reference} to={`/journal/${reference}`} />
      </>
    ),
    mark: 'done',
  }
  if (status === 'SENT' || status === 'IN_DOUBT') return [sent, { id: 'open', time: t('course.now'), title: t(`course.${status}`), detail: t('course.open') }]
  // People resolved it when the settling journal carries a checker of its own. Otherwise the adapter answered.
  const byPeople = settlement !== undefined && settlement.maker !== maker
  return [
    sent,
    {
      id: 'answer',
      time: resolvedAt ? formatTime(resolvedAt) : '',
      title: t(byPeople ? `course.resolved.${status}` : `course.${status}`),
      detail: (
        <>
          {byPeople && `${t('course.people', { maker: person(settlement.maker), checker: person(settlement.checker) })}, `}
          {settlementReference && <Identifier value={settlementReference} to={`/journal/${settlementReference}`} />}
        </>
      ),
      mark: status === 'SETTLED' ? 'done' : 'undone',
    },
  ]
}

function OrderSheet({ order, children }: { order: PaymentOrder; children?: React.ReactNode }) {
  const t = useT(words)
  const p = useT(posting)
  const language = useLanguage()
  const person = usePerson()
  const { mode } = useSession()
  const outgoing = useRead('journals/{reference}', { reference: order.reference }).data
  const settlement = useRead('journals/{reference}', { reference: order.settlementReference ?? '' }, { when: order.settlementReference !== null }).data
  const course = useCourse(order, settlement)
  return (
    <Sheet>
      <Section title={t('order')} note={<StatusWord code={order.status} />} actions={<ProvenanceTag mode={mode ?? 'PENDING'} />}>
        <p className={styles.orderId} data-order-status={order.status}>
          {order.orderId}
        </p>
        <p className={styles.meaning}>{t(`order.meaning.${order.status}`, { amount: rp(order.amount), fee: rp(order.fee), total: rp(add(order.amount, order.fee)) })}</p>
      </Section>
      <Section title={t('order.details')}>
        <Facts
          layout="pairs"
          items={[
            { label: p('from'), value: <><AccountName accountNo={order.fromAccountNo} fallback="" /> <Identifier value={order.fromAccountNo} /></> },
            { label: t('receiver'), value: <>{order.beneficiaryName}, {order.toBank} <span className="mono">{order.toAccountNo}</span></> },
            { label: t('rail.single'), value: railOf(order.rail)?.name ?? order.rail },
            { label: p('amount'), value: <strong>{rp(order.amount)}</strong> },
            { label: p('fee'), value: isZero(order.fee) ? p('fee.none') : rp(order.fee) },
            { label: t('total'), value: rp(add(order.amount, order.fee)) },
            { label: p('receipt.businessDate'), value: formatDate(order.businessDate, language) },
            { label: t('order.maker'), value: person(order.maker) },
          ]}
        />
      </Section>
      <Section title={t('course')}>
        <Timeline label={t('course')} events={course} />
      </Section>
      {outgoing && (
        <Section title={t('entries.sent')} note={<Identifier value={outgoing.reference} to={`/journal/${outgoing.reference}`} />} flush>
          <JournalEntries title={t('entries.sent')} lines={outgoing.lines} />
        </Section>
      )}
      {settlement && (
        <Section title={t(order.status === 'REJECTED' ? 'entries.returned' : 'entries.settled')} note={<Identifier value={settlement.reference} to={`/journal/${settlement.reference}`} />} flush>
          <JournalEntries title={t(order.status === 'REJECTED' ? 'entries.returned' : 'entries.settled')} lines={settlement.lines} />
        </Section>
      )}
      {children}
    </Sheet>
  )
}

/** The order as it stands, with what it waits for: the decision of a second person, or someone who may resolve it. */
function ShowOrder({ order, waiting }: { order: PaymentOrder; waiting: ApprovalDetail | undefined }) {
  const t = useT(words)
  const word = useT(common)
  const list = useRoleList()
  const { user, can, candidatesFor } = useSession()
  usePageMessage(useOrderMessage(order))
  // While the outcome is open, a new transfer is the wrong next step: it could pay twice.
  usePrimaryAction(can('payment:post') && !isUnresolved(order) ? { label: t('EXTERNAL_TRANSFER.again'), run: () => navigate('/payments/transfer') } : { label: t('orders'), run: () => navigate('/payments/orders') })
  const own = order.maker === user?.userId
  return (
    <Page title={t('order.title', { id: order.orderId })} code={CODE} sub={t('order.sub')} tools={<Button onClick={() => window.print()}>{word('print')}</Button>}>
      {waiting && <WaitingRequest approval={waiting} />}
      <OrderSheet order={order}>
        {isUnresolved(order) && !waiting && (
          <Section title={t('resolve')} note={t('resolve.note')}>
            <p>{t(own && can('payment:resolve') ? 'resolve.own' : 'resolve.others', { roles: list(approverRolesOf('ORDER_RESOLVE')) })}</p>
            <ActAs users={candidatesFor('payment:resolve', order.maker)} />
          </Section>
        )}
      </OrderSheet>
    </Page>
  )
}

/** Back office enters what it learned from the rail operator. A second person approves before anything is posted. */
function ResolveOrder({ order }: { order: PaymentOrder }) {
  const t = useT(words)
  const p = useT(posting)
  const { user } = useSession()
  const { data: from } = useAccount(order.fromAccountNo)
  const work = useWork({
    desk: orderDesk(`${user?.userId}.${order.orderId}`),
    operation: 'ORDER_RESOLVE',
    payload: ({ outcome }) => ({ orderId: order.orderId, outcome: outcome || 'SETTLED' }),
    check: async ({ outcome }) => problemsOf([['outcome', outcome ? undefined : words.ref('error.outcome')]]),
    onPosted: () => navigate('/payments/orders'), // the policy always asks for approval, so this is only a safeguard
  })
  const { outcome } = work.draft
  const policy = usePolicy('ORDER_RESOLVE')
  const { amount, fee, rail } = order
  const lines = outcome === 'SETTLED' ? settlementLines(rail, amount) : outcome === 'REJECTED' && from ? returnedLines(from, amount, fee) : []
  const entries = <PreviewEntries title={p('entries')} lines={lines} waiting={t('resolve.waiting')} />
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('order.title', { id: order.orderId })}
      code={CODE}
      sub={t('resolve.sub')}
      back="/payments/orders"
      resting={{ text: t('resolve.message'), tone: 'unknown' }}
      prompt={false}
      reviewLabel={t('resolve.review')}
      review={{
        title: t('resolve.review.title'),
        post: p('submit'),
        policy,
        facts: [
          { label: t('order'), value: order.orderId },
          { label: t('receiver'), value: `${order.beneficiaryName}, ${order.toBank} ${order.toAccountNo}` },
          { label: p('amount'), value: <strong>{rp(amount)}</strong> },
          { label: t('resolve.outcome'), value: outcome && <StatusWord code={outcome} /> },
        ],
        children: entries,
      }}
      aside={
        <>
          {entries}
          <PolicyNote policy={policy} />
        </>
      }
      after={<OrderSheet order={order} />}
    >
      <Choice
        id={`${FORM}-outcome`}
        label={t('resolve.question', { rail: railOf(rail)?.name ?? rail })}
        value={outcome}
        readOnly={work.readOnly}
        error={work.errorOf('outcome')}
        onChange={(next) => work.change({ outcome: next })}
        options={[
          { value: 'SETTLED', label: t('resolve.SETTLED'), detail: t('resolve.SETTLED.text', { amount: rp(amount) }) },
          { value: 'REJECTED', label: t('resolve.REJECTED'), detail: t('resolve.REJECTED.text', { total: rp(add(amount, fee)) }) },
        ]}
      />
    </WorkPage>
  )
}

export default function OrderPage({ params }: PageProps) {
  const id = params.orderId ?? ''
  const t = useT(words)
  const { user, can } = useSession()
  const { query, order } = useOrder(id)
  const pending = useWaiting('ORDER_RESOLVE', ({ payload }) => textOf(payload, 'orderId') === id)
  const idle = isIdle(useStore(orderDesk(`${user?.userId}.${id}`).intent).phase)
  if (order) {
    const waiting = isUnresolved(order) ? pending : undefined
    return isUnresolved(order) && can('payment:resolve') && order.maker !== user?.userId && !(waiting && idle) ? <ResolveOrder order={order} /> : <ShowOrder order={order} waiting={waiting} />
  }
  return (
    <Page title={t('order.title', { id })} code={CODE}>
      <Sheet>
        <Ready query={query} permission="journal:read">
          {() => <EmptyState title={t('order.missing', { id })}>{t('order.missingBody')}</EmptyState>}
        </Ready>
      </Sheet>
    </Page>
  )
}
