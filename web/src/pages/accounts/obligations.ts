import type { BankClient } from '@/data/client'
import { readAll, useCollected } from '@/data/collect'
import type { Account, DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'

export type Deposit = DataOf<'term-deposits/{accountNo}'>
export type Loan = DataOf<'loans/{accountNo}'>
export type VirtualAccount = DataOf<'payments/virtual-accounts'>['items'][number]
export type Hold = DataOf<'accounts/{accountNo}/holds'>['items'][number]
export type Order = DataOf<'payments/orders'>['items'][number]

/** Largest page of the contract. Virtual accounts and orders have no account filter, so they are read whole and matched here. */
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

interface Owner {
  accountNo: string
  cifNo: string
  seesLoans: boolean
}

/**
 * Deposits and loans that settle through an account. They belong to its customer, and their lists have no filter
 * for either, so each one is read by its number. That way none is missing in a bank with thousands of them.
 */
async function readProducts(client: BankClient, { accountNo, cifNo, seesLoans }: Owner, signal: AbortSignal): Promise<{ deposits: Deposit[]; loans: Loan[] }> {
  const owned = await readAll(client, 'customers/{cifNo}/accounts', { cifNo }, signal)
  const numbers = (kind: Account['kind']) => owned.filter((account) => account.kind === kind).map((account) => account.accountNo)
  const [deposits, loans] = await Promise.all([
    Promise.all(numbers('TERM_DEPOSIT').map((number) => client.read('term-deposits/{accountNo}', { accountNo: number }, signal))),
    Promise.all(seesLoans ? numbers('LOAN').map((number) => client.read('loans/{accountNo}', { accountNo: number }, signal)) : []),
  ])
  return { deposits: deposits.filter(({ linkedAccountNo }) => linkedAccountNo === accountNo), loans: loans.filter(({ settlementAccountNo }) => settlementAccountNo === accountNo) }
}

/** Everything that hangs on an account. As long as something is active, the account cannot be closed. */
export function useObligations({ accountNo, cifNo }: Pick<Account, 'accountNo' | 'cifNo'>): Obligations {
  const { can } = useSession()
  const seesLoans = can('loan:read') || can('loan:repay')
  const seesOrders = can('journal:read')
  const holds = useRead('accounts/{accountNo}/holds', { accountNo, size: ALL })
  const products = useCollected('products of account', { accountNo, cifNo, seesLoans }, readProducts)
  const virtualAccounts = useRead('payments/virtual-accounts', { size: ALL })
  const orders = useRead('payments/orders', { size: ALL }, { when: seesOrders })
  const lists = [holds, virtualAccounts, ...(seesOrders ? [orders] : [])]
  return {
    ready: products.data !== undefined && lists.every(({ data }) => data !== undefined),
    complete: lists.every(({ data }) => data === undefined || data.total <= ALL),
    seesLoans,
    holds: holds.data?.items ?? [],
    deposits: products.data?.deposits ?? [],
    loans: products.data?.loans ?? [],
    virtualAccounts: virtualAccounts.data?.items.filter((item) => item.accountNo === accountNo) ?? [],
    orders: orders.data?.items.filter((order) => order.fromAccountNo === accountNo && (order.status === 'SENT' || order.status === 'IN_DOUBT')) ?? [],
  }
}
