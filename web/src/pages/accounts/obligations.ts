import type { DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'

export type Deposit = DataOf<'term-deposits'>['items'][number]
export type Loan = DataOf<'loans'>['items'][number]
export type VirtualAccount = DataOf<'payments/virtual-accounts'>['items'][number]
export type Hold = DataOf<'accounts/{accountNo}/holds'>['items'][number]
export type Order = DataOf<'payments/orders'>['items'][number]

/** Largest page of the contract. These lists have no account filter, so they are read whole and matched here. */
const ALL = 200

export interface Obligations {
  ready: boolean
  holds: readonly Hold[]
  deposits: readonly Deposit[]
  loans: readonly Loan[]
  virtualAccounts: readonly VirtualAccount[]
  /** Payment orders without a final answer from the rail. */
  orders: readonly Order[]
  /** False for roles without access to loans. The bank still checks them. */
  seesLoans: boolean
  /** False when a list was longer than one page, so that something may be missing here. */
  complete: boolean
}

/** Everything that hangs on an account. As long as something is active, the account cannot be closed. */
export function useObligations(accountNo: string): Obligations {
  const { can } = useSession()
  const seesLoans = can('loan:read') || can('loan:repay')
  const seesOrders = can('journal:read')
  const holds = useRead('accounts/{accountNo}/holds', { accountNo, size: ALL })
  const deposits = useRead('term-deposits', { size: ALL })
  const loans = useRead('loans', { size: ALL }, { when: seesLoans })
  const virtualAccounts = useRead('payments/virtual-accounts', { size: ALL })
  const orders = useRead('payments/orders', { size: ALL }, { when: seesOrders })
  const lists = [holds, deposits, virtualAccounts, ...(seesLoans ? [loans] : []), ...(seesOrders ? [orders] : [])]
  return {
    ready: lists.every(({ data }) => data !== undefined),
    complete: lists.every(({ data }) => data === undefined || data.total <= ALL),
    seesLoans,
    holds: holds.data?.items ?? [],
    deposits: deposits.data?.items.filter((deposit) => deposit.linkedAccountNo === accountNo) ?? [],
    loans: loans.data?.items.filter((loan) => loan.settlementAccountNo === accountNo) ?? [],
    virtualAccounts: virtualAccounts.data?.items.filter((item) => item.accountNo === accountNo) ?? [],
    orders: orders.data?.items.filter((order) => order.fromAccountNo === accountNo && (order.status === 'SENT' || order.status === 'IN_DOUBT')) ?? [],
  }
}
