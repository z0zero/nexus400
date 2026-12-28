import type { Fact } from '@/ui/Facts'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { railOf } from '@/data/catalog'
import { useLanguage, useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { formatAccountNo } from '@/lib/format'
import { add, compare, formatMoneyWithSymbol, isZero, subtract, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { amountInWords } from '@/lib/words'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { rupiah } from '@/ui/posting/checks'
import { useEntries } from '@/ui/posting/useEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { PolicyNote, WorkPage } from '@/ui/posting/WorkPage'
import { StatusWord } from '@/ui/StatusWord'
import { paymentDesk } from './desks'
import { PaymentFields, useParties } from './PaymentFields'
import { checkPayment, chosenRail, EMPTY_PAYMENT, feeFor, linesFor, payloadFor, readParties, tidyPayment, type Parties, type PaymentDraft, type PaymentOperation } from './rules'
import styles from './Payments.module.css'

const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

type StaffPayment = Extract<PaymentOperation, 'EXTERNAL_TRANSFER' | 'VA_PAYMENT' | 'BILL_PAYMENT' | 'QRIS_PAYMENT'>
const CODE: Record<StaffPayment, string> = { EXTERNAL_TRANSFER: 'NXPAY02', VA_PAYMENT: 'NXPAY03', BILL_PAYMENT: 'NXPAY04', QRIS_PAYMENT: 'NXPAY05' }

/** Who gets the money, in the words of this kind of payment. */
export function useReceiver(): (operation: PaymentOperation, draft: PaymentDraft, parties: Parties) => readonly (Fact | false)[] {
  const t = useT(words)
  const p = useT(posting)
  const billers = useRead('payments/billers', { size: 200 }).data?.items ?? []
  const merchants = useRead('payments/merchants', { size: 200 }).data?.items ?? []
  return (operation, draft, { to, virtual }) => {
    switch (operation) {
      case 'EXTERNAL_TRANSFER':
        return [
          { label: t('receiver'), value: `${draft.name.trim()}, ${draft.bank.trim()} ${draft.to.trim()}` },
          { label: t('rail.single'), value: railOf(chosenRail(draft))?.name ?? '' },
        ]
      case 'VA_PAYMENT':
        return [{ label: t('virtual'), value: `${virtual?.name ?? ''} ${draft.virtual.trim()}` }, to !== undefined && { label: t('receiver'), value: `${to.customerName}, ${formatAccountNo(to.accountNo)}` }]
      case 'BILL_PAYMENT':
        return [
          { label: t('biller'), value: billers.find(({ billerCode }) => billerCode === draft.biller)?.name ?? draft.biller },
          { label: t('reference'), value: <span className="mono">{draft.reference.trim()}</span> },
        ]
      case 'QRIS_PAYMENT': {
        const merchant = merchants.find(({ merchantId }) => merchantId === draft.merchant)
        return [{ label: t('merchant'), value: merchant ? `${merchant.name}, ${merchant.city}` : draft.merchant }]
      }
      default:
        return to ? [{ label: p('to'), value: `${to.customerName}, ${formatAccountNo(to.accountNo)}` }] : []
    }
  }
}

/** What leaves the account, with the fee, and what is left. */
export function Totals({ amount, fee, available }: { amount: Decimal; fee: Decimal; available: Decimal | undefined }) {
  const t = useT(words)
  const p = useT(posting)
  const total = add(amount, fee)
  return (
    <div className={styles.block}>
      <Facts
        layout="pairs"
        items={[
          { label: p('amount'), value: rp(amount) },
          { label: p('fee'), value: isZero(fee) ? p('fee.none') : rp(fee) },
          { label: t('total'), value: <strong>{rp(total)}</strong> },
          available !== undefined && compare(available, total) >= 0 && { label: p('availableAfter'), value: rp(subtract(available, total)) },
        ]}
      />
    </div>
  )
}

/** The three answers another bank can give, before the money leaves. */
function Outcomes() {
  const t = useT(words)
  return (
    <div className={styles.block}>
      <h2 className={styles.blockHead}>{t('outcomes')}</h2>
      <dl className={styles.outcomes}>
        {(['SETTLED', 'REJECTED', 'IN_DOUBT'] as const).map((status) => (
          <div key={status}>
            <dt>
              <StatusWord code={status} />
            </dt>
            <dd>{t(`outcome.${status}`)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function PaymentPage({ operation }: { operation: StaffPayment }) {
  const t = useT(words)
  const p = useT(posting)
  const language = useLanguage()
  const toEntries = useEntries()
  const receiver = useReceiver()
  const { user } = useSession()
  const work = useWork({
    desk: paymentDesk(operation, user?.userId ?? ''),
    empty: EMPTY_PAYMENT,
    operation,
    tidy: tidyPayment,
    payload: (draft) => payloadFor(operation, draft),
    check: async (draft, client) => checkPayment(operation, draft, await readParties(client, operation, draft)),
    onPosted: ({ reference, result }) => navigate(result?.orderId ? `/payments/orders/${result.orderId}` : `/payments/receipt/${reference ?? ''}`),
  })
  const { draft } = work
  const parties = useParties(operation, draft)
  const amount = rupiah(draft.amount)
  const fee = feeFor(operation, draft)
  const policy = usePolicy(operation, amount)
  const lines = toEntries(linesFor(operation, draft, parties))
  const entries = <Entries title={p('entries')} currency="IDR" lines={lines} waiting={p('entries.waiting')} />
  const id = `pay-${operation.toLowerCase().replaceAll('_', '-')}`
  return (
    <WorkPage
      id={id}
      work={work}
      title={t(`${operation}.title`)}
      code={CODE[operation]}
      sub={t(`${operation}.sub`)}
      back="/payments"
      reviewLabel={t(`${operation}.review`)}
      review={
        amount === undefined ? undefined : {
          title: t(`${operation}.review.title`),
          post: t(`${operation}.post`),
          policy,
          facts: [
            { label: p('from'), value: `${parties.from?.customerName ?? ''}, ${formatAccountNo(parties.from?.accountNo ?? '')}` },
            ...receiver(operation, draft, parties),
            { label: p('amount'), value: <strong>{rp(amount)}</strong> },
            { label: p('words'), value: amountInWords(amount, 'IDR', language) },
            { label: p('fee'), value: isZero(fee) ? p('fee.none') : rp(fee) },
          ],
          children: entries,
        }
      }
      aside={
        <>
          {entries}
          {amount && lines.length > 0 && <Totals amount={amount} fee={fee} available={parties.from?.availableBalance} />}
          {amount && lines.length > 0 && <PolicyNote policy={policy} />}
          {operation === 'EXTERNAL_TRANSFER' && <Outcomes />}
        </>
      }
    >
      <PaymentFields id={id} operation={operation} work={work} parties={parties} />
    </WorkPage>
  )
}

export const ExternalTransferPage = () => <PaymentPage operation="EXTERNAL_TRANSFER" />
export const VirtualAccountPage = () => <PaymentPage operation="VA_PAYMENT" />
export const BillPage = () => <PaymentPage operation="BILL_PAYMENT" />
export const QrisPage = () => <PaymentPage operation="QRIS_PAYMENT" />
