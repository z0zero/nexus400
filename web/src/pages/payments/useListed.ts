import { useState } from 'react'
import { useRead } from '@/data/query'
import type { PaymentOrder, SuspenseItem } from './rules'

const SIZE = 200

/** The contract lists orders and has no address for a single one, so the pages are searched from the newest on. */
export function useOrder(orderId: string, when = true) {
  const [page, setPage] = useState(0)
  const query = useRead('payments/orders', { page, size: SIZE }, { when })
  const order: PaymentOrder | undefined = query.data?.items.find((item) => item.orderId === orderId)
  if (query.data && !order && (page + 1) * SIZE < query.data.total) setPage(page + 1)
  return { query, order }
}

/** The same for suspense items. */
export function useSuspenseItem(suspenseId: string) {
  const [page, setPage] = useState(0)
  const query = useRead('suspense', { page, size: SIZE })
  const item: SuspenseItem | undefined = query.data?.items.find((entry) => entry.suspenseId === suspenseId)
  if (query.data && !item && (page + 1) * SIZE < query.data.total) setPage(page + 1)
  return { query, item }
}
