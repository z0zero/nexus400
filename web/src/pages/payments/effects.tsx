import { railOf } from '@/data/catalog'
import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { formatAccountNo } from '@/lib/format'
import { add, formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'
import { payrollFee, useAccounts } from './payroll'
import { billLines, outgoingLines, payrollLines, returnedLines, settlementLines, suspenseLines, virtualAccountLines } from './postings'
import { usePerson } from './people'
import { EMPTY_PAYMENT, feeFor } from './rules'
import { useOrder, useSuspenseItem } from './useListed'
import styles from './Payments.module.css'

const REQUESTS: readonly string[] = ['EXTERNAL_TRANSFER', 'VA_PAYMENT', 'BILL_PAYMENT', 'PAYROLL_BATCH', 'ORDER_RESOLVE', 'SUSPENSE_RESOLVE']
export const isPaymentRequest = (operation: string): boolean => REQUESTS.includes(operation)

const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')
interface EffectProps {
  approval: ApprovalDetail
}

function usePayer(payload: ApprovalDetail['payload']) {
  const p = useT(posting)
  const accountNo = textOf(payload, 'fromAccountNo')
  const { data: from } = useAccount(accountNo)
  return { from, fact: { label: p('from'), value: `${from?.customerName ?? ''} ${formatAccountNo(accountNo)}`.trim() } }
}

function TransferEffect({ approval: { payload } }: EffectProps) {
  const t = useT(words)
  const p = useT(posting)
  const { from, fact } = usePayer(payload)
  const [rail, amount] = [textOf(payload, 'rail'), textOf(payload, 'amount')]
  const fee = railOf(rail)?.fee ?? '0.00'
  return (
    <EffectSection
      note={t('effect.outgoing')}
      facts={[
        fact,
        { label: t('receiver'), value: `${textOf(payload, 'beneficiaryName')}, ${textOf(payload, 'toBank')} ${textOf(payload, 'toAccountNo')}` },
        { label: t('rail'), value: railOf(rail)?.name ?? rail },
        { label: p('amount'), value: rp(amount) },
        { label: p('fee'), value: rp(fee) },
      ]}
      lines={from ? outgoingLines(from, amount, fee) : []}
    />
  )
}

function VirtualAccountEffect({ approval: { payload } }: EffectProps) {
  const t = useT(words)
  const p = useT(posting)
  const { from, fact } = usePayer(payload)
  const [vaNo, amount] = [textOf(payload, 'vaNo'), textOf(payload, 'amount')]
  const virtual = useRead('payments/virtual-accounts', { size: 200 }).data?.items.find((item) => item.vaNo === vaNo)
  const { data: to } = useAccount(virtual?.accountNo ?? '')
  return <EffectSection facts={[fact, { label: t('virtual'), value: `${virtual?.name ?? ''} ${vaNo}`.trim() }, to && { label: t('receiver'), value: `${to.customerName} ${formatAccountNo(to.accountNo)}` }, { label: p('amount'), value: rp(amount) }]} lines={from && to ? virtualAccountLines(from, to, amount) : []} />
}

function BillEffect({ approval: { payload } }: EffectProps) {
  const t = useT(words)
  const p = useT(posting)
  const { from, fact } = usePayer(payload)
  const amount = textOf(payload, 'amount')
  const code = textOf(payload, 'billerCode')
  const biller = useRead('payments/billers', { size: 200 }).data?.items.find(({ billerCode }) => billerCode === code)
  const fee = feeFor('BILL_PAYMENT', EMPTY_PAYMENT)
  return <EffectSection facts={[fact, { label: t('biller'), value: biller?.name ?? code }, { label: t('reference'), value: textOf(payload, 'billReference') }, { label: p('amount'), value: rp(amount) }, { label: p('fee'), value: rp(fee) }]} lines={from ? billLines(from, amount, fee) : []} />
}

interface RequestedLine {
  no: number
  accountNo: string
  amount: Decimal
}
const linesOf = (payload: ApprovalDetail['payload']): readonly RequestedLine[] => (Array.isArray(payload.lines) ? (payload.lines as { accountNo: string; amount: Decimal }[]).map(({ accountNo, amount }, index) => ({ no: index + 1, accountNo, amount })) : [])

function PayrollEffect({ approval: { payload } }: EffectProps) {
  const t = useT(words)
  const p = useT(posting)
  const { from, fact } = usePayer(payload)
  const lines = linesOf(payload)
  const find = useAccounts(lines.map(({ accountNo }) => accountNo))
  const credits = lines.flatMap(({ accountNo, amount }) => {
    const to = find(accountNo).data
    return to ? [{ to, amount }] : []
  })
  const total = add('0.00', ...lines.map(({ amount }) => amount))
  const fee = payrollFee(lines.length)
  const columns: readonly Column<RequestedLine>[] = [
    { id: 'no', header: t('line'), slot: 'metaEnd', width: '56px', cell: ({ no }) => no },
    { id: 'employee', header: t('line.employee'), slot: 'primary', cell: ({ accountNo }) => <strong>{find(accountNo).data?.customerName ?? ''}</strong> },
    { id: 'account', header: p('account'), slot: 'meta', cell: ({ accountNo }) => <span className="mono nowrap">{formatAccountNo(accountNo)}</span> },
    { id: 'amount', header: t('amount.idr'), slot: 'amount', align: 'end', cell: ({ amount }) => <Money value={amount} currency="IDR" /> },
  ]
  return (
    <EffectSection
      facts={[fact, { label: t('payroll.batch'), value: textOf(payload, 'batchName') }, { label: t('payroll.lines'), value: lines.length }, { label: t('payroll.sum'), value: rp(total) }, { label: p('fee'), value: rp(fee) }, { label: t('total'), value: <strong>{rp(add(total, fee))}</strong> }]}
      lines={from && credits.length === lines.length ? payrollLines(from, credits, fee) : []}
    >
      <div className={styles.effectList}>
        <LedgerTable caption={t('payroll.list')} columns={columns} rows={lines} rowKey={({ no }) => String(no)} rowName={({ no }) => t('line.name', { line: no })} />
      </div>
    </EffectSection>
  )
}

/** The maker of the order may not decide either. The engine refuses that, so the page says it before anyone tries. */
function OrderEffect({ approval: { payload } }: EffectProps) {
  const t = useT(words)
  const p = useT(posting)
  const person = usePerson()
  const { user } = useSession()
  const [orderId, outcome] = [textOf(payload, 'orderId'), textOf(payload, 'outcome')]
  const { order } = useOrder(orderId)
  const { data: from } = useAccount(order?.fromAccountNo ?? '')
  const lines = !order ? [] : outcome === 'SETTLED' ? settlementLines(order.rail, order.amount) : from ? returnedLines(from, order.amount, order.fee) : []
  return (
    <EffectSection
      note={order?.maker === user?.userId && order ? t('effect.ownOrder') : undefined}
      facts={[
        { label: t('order'), value: <a href={`#/payments/orders/${orderId}`}>{orderId}</a> },
        order && { label: t('receiver'), value: `${order.beneficiaryName}, ${order.toBank} ${order.toAccountNo}` },
        order && { label: p('amount'), value: rp(order.amount) },
        order && { label: p('fee'), value: rp(order.fee) },
        order && { label: t('order.maker'), value: person(order.maker) },
        { label: t('resolve.outcome'), value: <strong>{t(outcome === 'SETTLED' ? 'resolve.SETTLED' : 'resolve.REJECTED')}</strong> },
      ]}
      lines={lines}
    />
  )
}

function SuspenseEffect({ approval: { payload } }: EffectProps) {
  const t = useT(words)
  const p = useT(posting)
  const [suspenseId, action, accountNo] = [textOf(payload, 'suspenseId'), textOf(payload, 'action'), textOf(payload, 'accountNo')]
  const { item } = useSuspenseItem(suspenseId)
  const { data: to } = useAccount(accountNo)
  const returns = action === 'RETURN'
  return (
    <EffectSection
      facts={[
        { label: t('suspense.item'), value: <a href={`#/payments/incoming/${suspenseId}`}>{suspenseId}</a> },
        item && { label: t('suspense.sender'), value: `${item.senderName}, ${item.senderBank}` },
        item && { label: t('suspense.to'), value: item.toAccountNo },
        item && { label: p('amount'), value: rp(item.amount) },
        { label: t('suspense.action'), value: <strong>{t(returns ? 'suspense.RETURN' : 'suspense.CREDIT_ACCOUNT')}</strong> },
        !returns && { label: p('to'), value: `${to?.customerName ?? ''} ${formatAccountNo(accountNo)}`.trim() },
      ]}
      lines={item && (returns || to) ? suspenseLines(item.rail, returns ? undefined : to, item.amount) : []}
    />
  )
}

/** What a waiting payment, payroll or resolution posts once it is approved. */
export function PaymentEffect({ approval }: EffectProps) {
  switch (approval.operation) {
    case 'EXTERNAL_TRANSFER':
      return <TransferEffect approval={approval} />
    case 'VA_PAYMENT':
      return <VirtualAccountEffect approval={approval} />
    case 'BILL_PAYMENT':
      return <BillEffect approval={approval} />
    case 'PAYROLL_BATCH':
      return <PayrollEffect approval={approval} />
    case 'ORDER_RESOLVE':
      return <OrderEffect approval={approval} />
    default:
      return <SuspenseEffect approval={approval} />
  }
}
