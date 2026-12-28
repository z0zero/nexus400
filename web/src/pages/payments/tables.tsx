import type { ReactNode } from 'react'
import { railOf } from '@/data/catalog'
import { useLanguage, useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { payments as words } from '@/i18n/payments.id'
import { formatDate, formatTime } from '@/lib/format'
import { href, navigate } from '@/lib/router'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { useRowText } from '@/ui/rowText'
import { StatusWord } from '@/ui/StatusWord'
import type { PaymentOrder, SuspenseItem } from './rules'

/** A name that leads somewhere. On a small screen the whole row is the button, so it is text there. */
export function RowLink({ to, children }: { to: string; children: ReactNode }) {
  return useRowText() ? <strong>{children}</strong> : <a href={href(to)}>{children}</a>
}

/** Payment orders, newest first. */
export function OrderTable({ caption, orders }: { caption: string; orders: readonly PaymentOrder[] }) {
  const t = useT(words)
  const language = useLanguage()
  const columns: readonly Column<PaymentOrder>[] = [
    { id: 'id', header: t('order'), slot: 'metaEnd', cell: ({ orderId }) => <Identifier value={orderId} to={`/payments/orders/${orderId}`} /> },
    {
      id: 'receiver',
      header: t('receiver'),
      slot: 'primary',
      cell: ({ beneficiaryName, toBank }) => (
        <>
          <strong>{beneficiaryName}</strong> <span className="help">{toBank}</span>
        </>
      ),
    },
    { id: 'rail', header: t('rail.single'), slot: 'meta', cell: ({ rail }) => <span className="nowrap">{railOf(rail)?.name ?? rail}</span> },
    { id: 'at', header: t('orders.at'), slot: 'meta', cell: ({ businessDate, createdAt }) => <span className="nowrap">{`${formatDate(businessDate, language)}, ${formatTime(createdAt)}`}</span> },
    { id: 'amount', header: t('amount.idr'), align: 'end', slot: 'amount', cell: ({ amount }) => <Money value={amount} currency="IDR" /> },
    { id: 'status', header: t('status'), slot: 'status', cell: ({ status }) => <StatusWord code={status} /> },
  ]
  return <LedgerTable caption={caption} columns={columns} rows={orders} rowKey={({ orderId }) => orderId} rowName={({ orderId }) => orderId} onOpen={({ orderId }) => navigate(`/payments/orders/${orderId}`)} />
}

/** Money that came in and has no account yet. The reason is the catalogue text of the refusal. */
export function SuspenseTable({ caption, items }: { caption: string; items: readonly SuspenseItem[] }) {
  const t = useT(words)
  const text = useText()
  const columns: readonly Column<SuspenseItem>[] = [
    { id: 'id', header: t('suspense.item'), slot: 'metaEnd', cell: ({ suspenseId }) => <Identifier value={suspenseId} to={`/payments/incoming/${suspenseId}`} /> },
    {
      id: 'sender',
      header: t('suspense.sender'),
      slot: 'primary',
      cell: ({ senderName, senderBank }) => (
        <>
          <strong>{senderName}</strong> <span className="help">{senderBank}</span>
        </>
      ),
    },
    { id: 'to', header: t('suspense.to'), cell: ({ toAccountNo }) => <Identifier value={toAccountNo} /> },
    { id: 'reason', header: t('suspense.reason'), slot: 'meta', cell: ({ reason }) => text(errorText(reason)) },
    { id: 'amount', header: t('amount.idr'), align: 'end', slot: 'amount', cell: ({ amount }) => <Money value={amount} currency="IDR" /> },
    { id: 'status', header: t('status'), slot: 'status', cell: ({ status }) => <StatusWord code={status} /> },
  ]
  return <LedgerTable caption={caption} columns={columns} rows={items} rowKey={({ suspenseId }) => suspenseId} rowName={({ suspenseId }) => suspenseId} onOpen={({ suspenseId }) => navigate(`/payments/incoming/${suspenseId}`)} />
}
