import { feeOf, railOf, rolesWith } from '@/data/catalog'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { payments as words } from '@/i18n/payments.id'
import { useRoleList } from '@/i18n/useRoleList'
import { usePageMessage } from '@/lib/dock'
import { useKeys } from '@/lib/keys'
import { formatMoneyWithSymbol, isZero, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { ButtonRow, LinkButton } from '@/ui/Button'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { OwnRequests } from '@/ui/posting/OwnRequests'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { Ready } from '@/ui/States'
import { useOpenOrders } from './OrdersPage'
import { BANK_RAILS } from './rules'
import { OrderTable, RowLink, SuspenseTable } from './tables'

const LATEST = 5
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

const KINDS = [
  { operation: 'EXTERNAL_TRANSFER', path: '/payments/transfer', permission: 'payment:post' },
  { operation: 'VA_PAYMENT', path: '/payments/virtual-account', permission: 'payment:post' },
  { operation: 'BILL_PAYMENT', path: '/payments/bill', permission: 'payment:post' },
  { operation: 'QRIS_PAYMENT', path: '/payments/qris', permission: 'payment:post' },
  { operation: 'PAYROLL_BATCH', path: '/payments/payroll', permission: 'payroll:post' },
] as const
type Kind = (typeof KINDS)[number]
const REQUESTS: readonly string[] = [...KINDS.map(({ operation }) => operation), 'ORDER_RESOLVE', 'SUSPENSE_RESOLVE']

/** Every way to pay with its price and its limits, as on the notice at a counter. */
function Kinds() {
  const t = useT(words)
  const list = useRoleList()
  const { can } = useSession()
  const qris = railOf('QRIS')
  const feeText: Record<Kind['operation'], string> = {
    EXTERNAL_TRANSFER: t('kind.fee.from', { fee: rp(BANK_RAILS[0]!.fee) }),
    VA_PAYMENT: t('kind.fee.none'),
    BILL_PAYMENT: rp(feeOf('BILL_PAYMENT', 'IDR')),
    QRIS_PAYMENT: !qris || isZero(qris.fee) ? t('kind.fee.none') : rp(qris.fee),
    PAYROLL_BATCH: t('kind.fee.line', { fee: rp(feeOf('PAYROLL_LINE', 'IDR')) }),
  }
  const columns: readonly Column<Kind>[] = [
    { id: 'kind', header: t('kind'), slot: 'primary', width: '24%', cell: ({ operation, path, permission }) => (can(permission) ? <RowLink to={path}>{t(`${operation}.name`)}</RowLink> : <strong>{t(`${operation}.name`)}</strong>) },
    { id: 'for', header: t('kind.for'), slot: 'meta', cell: ({ operation }) => t(`${operation}.for`, { max: rp(qris?.maxAmount ?? '0.00') }) },
    { id: 'fee', header: t('kind.fee'), slot: 'amount', align: 'end', width: '20%', cell: ({ operation }) => feeText[operation] },
    { id: 'who', header: t('kind.who'), slot: 'status', width: '24%', cell: ({ permission }) => (can(permission) ? t('kind.you') : t('kind.only', { roles: list(rolesWith(permission)) })) },
  ]
  const open = ({ path, permission }: Kind) => can(permission) && navigate(path)
  return <LedgerTable caption={t('kinds')} columns={columns} rows={KINDS} rowKey={({ operation }) => operation} rowName={({ operation }) => t(`${operation}.name`)} onOpen={KINDS.some(({ permission }) => can(permission)) ? open : undefined} />
}

/** Orders without an answer and money without an account: the two things that do not finish by themselves. */
function Attention() {
  const t = useT(words)
  const { can } = useSession()
  const orders = useOpenOrders()
  const suspense = useRead('suspense', { status: 'OPEN', size: LATEST }, { when: can('recon:read') })
  const items = suspense.data?.items ?? []
  if (orders.count === 0 && items.length === 0) return null
  return (
    <>
      {orders.count > 0 && (
        <Section title={t('attention.orders')} note={t('attention.orders.note', { count: orders.count })} actions={<LinkButton to={`/payments/orders?status=${orders.status}`}>{t('orders.show')}</LinkButton>} flush>
          <OrderTable caption={t('attention.orders')} orders={orders.orders.slice(0, LATEST)} />
        </Section>
      )}
      {items.length > 0 && (
        <Section title={t('attention.suspense')} note={t('attention.suspense.note', { count: suspense.data?.total ?? 0 })} actions={<LinkButton to="/payments/incoming">{t('incoming.show')}</LinkButton>} flush>
          <SuspenseTable caption={t('attention.suspense')} items={items} />
        </Section>
      )}
    </>
  )
}

export default function PaymentsPage() {
  const t = useT(words)
  const { can } = useSession()
  const [pays, reads] = [can('payment:post'), can('journal:read')]
  const latest = useRead('payments/orders', { size: LATEST }, { when: reads })
  const orders = useOpenOrders()
  usePageMessage(orders.known ? { text: orders.count > 0 ? t('orders.open', { count: orders.count }) : t(pays || can('payroll:post') ? 'message.choose' : 'message.look'), ...(orders.count > 0 && { tone: 'unknown' as const }) } : undefined)
  useKeys([
    ...(pays ? [{ key: 'F6' as const, label: t('EXTERNAL_TRANSFER.again'), run: () => navigate('/payments/transfer') }] : []),
    ...(reads ? [{ key: 'F8' as const, label: t('orders'), run: () => navigate('/payments/orders') }] : []),
  ])
  return (
    <Page
      title={t('title')}
      code="NXPAY01"
      sub={t('sub')}
      tools={
        <ButtonRow>
          {(reads || can('recon:read')) && <LinkButton to="/payments/incoming">{t('incoming')}</LinkButton>}
          {reads && <LinkButton to="/payments/channels">{t('channels')}</LinkButton>}
        </ButtonRow>
      }
    >
      <OwnRequests operations={REQUESTS} title={(count) => t('requests.title', { count })}>
        <p>{t('requests.body')}</p>
      </OwnRequests>
      <Sheet>
        <Attention />
        <Section title={t('kinds')} note={t('kinds.note')} flush>
          <Kinds />
        </Section>
        <Section title={t('latest')} note={t('latest.note')} actions={reads && <LinkButton to="/payments/orders">{t('orders.show')}</LinkButton>} flush={Boolean(latest.data?.total)}>
          <Ready query={latest} permission="journal:read">
            {({ items }) => (items.length === 0 ? <p>{t('latest.none')}</p> : <OrderTable caption={t('latest')} orders={items} />)}
          </Ready>
        </Section>
      </Sheet>
    </Page>
  )
}
