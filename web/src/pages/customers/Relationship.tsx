import type { ReactNode } from 'react'
import { findRoute } from '@/app/routes'
import type { BankClient } from '@/data/client'
import { readAll, useCollected } from '@/data/collect'
import type { Account, CustomerDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate } from '@/lib/format'
import { navigate } from '@/lib/router'
import { AccountStatus } from '@/pages/accounts/AccountStatus'
import { JournalTable } from '@/pages/journal/JournalTable'
import { startTransferFrom } from '@/pages/transfer/desk'
import { Button, LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { isTransactional, obstacleOf } from '@/ui/posting/checks'
import { Section } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'

const RECENT = 5

export const readAccounts = (client: BankClient, { cifNo }: { cifNo: string }, signal: AbortSignal) => readAll(client, 'customers/{cifNo}/accounts', { cifNo }, signal)

/** The lists of deposits and loans have no customer filter, so each one is read by its number. That way none is missing. */
type Numbers = { numbers: readonly string[] }
const numbersOf = (accounts: readonly Account[]): Numbers => ({ numbers: accounts.map(({ accountNo }) => accountNo) })
const readDeposits = (client: BankClient, { numbers }: Numbers, signal: AbortSignal) => Promise.all(numbers.map((accountNo) => client.read('term-deposits/{accountNo}', { accountNo }, signal)))
const readLoans = (client: BankClient, { numbers }: Numbers, signal: AbortSignal) => Promise.all(numbers.map((accountNo) => client.read('loans/{accountNo}', { accountNo }, signal)))
type Deposit = Awaited<ReturnType<typeof readDeposits>>[number]
type Loan = Awaited<ReturnType<typeof readLoans>>[number]

interface PartProps {
  accounts: readonly Account[]
  action?: ReactNode
}

function Accounts({ accounts, action }: PartProps) {
  const t = useT(customers)
  const name = useNames()
  const { user, can } = useSession()
  const start = (account: Account) => {
    startTransferFrom(user?.userId ?? '', formatAccountNo(account.accountNo))
    navigate('/transfer')
  }
  const columns: readonly Column<Account>[] = [
    { id: 'number', header: t('acc.number'), slot: 'meta', cell: (row) => <Identifier value={row.accountNo} to={`/accounts/${row.accountNo}`} /> },
    { id: 'product', header: t('acc.product'), slot: 'primary', cell: (row) => name('product', row.productCode) },
    { id: 'ledger', header: t('acc.ledger'), align: 'end', cell: (row) => <Money value={row.ledgerBalance} currency={row.currency} /> },
    { id: 'available', header: t('acc.available'), align: 'end', slot: 'amount', cell: (row) => <strong data-available={row.accountNo}><Money value={row.availableBalance} currency={row.currency} /></strong> },
    { id: 'currency', header: t('acc.currency'), slot: 'amount', cell: (row) => row.currency },
    { id: 'status', header: t('acc.status'), slot: 'status', cell: (row) => <AccountStatus account={row} /> },
    ...(can('transfer:post')
      ? [
          {
            id: 'transfer',
            header: t('acc.actions'),
            slot: 'action' as const,
            cell: (row: Account) =>
              obstacleOf(row, 'DEBIT') === undefined && (
                <Button onClick={() => start(row)} aria-label={`${t('acc.start')}, ${formatAccountNo(row.accountNo)}`}>
                  {t('acc.actions')}
                </Button>
              ),
          },
        ]
      : []),
  ]
  return (
    <Section title={t('accounts')} note={t('accounts.count', { count: accounts.length })} actions={action} flush={accounts.length > 0}>
      {accounts.length === 0 ? <p>{t('accounts.empty')}</p> : <LedgerTable caption={t('accounts')} columns={columns} rows={accounts} rowKey={(row) => row.accountNo} rowName={(row) => formatAccountNo(row.accountNo)} />}
    </Section>
  )
}

interface DepositRow {
  account: Account
  deposit: Deposit | undefined
}

function Deposits({ accounts, action }: PartProps) {
  const t = useT(customers)
  const name = useNames()
  const language = useLanguage()
  const query = useCollected('customer deposits', numbersOf(accounts), readDeposits, accounts.length > 0)
  const rows: DepositRow[] = accounts.map((account) => ({ account, deposit: query.data?.find(({ accountNo }) => accountNo === account.accountNo) }))
  const to = ({ account }: DepositRow) => `/deposits/${account.accountNo}`
  const columns: readonly Column<DepositRow>[] = [
    { id: 'number', header: t('dep.number'), slot: 'meta', cell: (row) => <Identifier value={row.account.accountNo} to={to(row)} /> },
    { id: 'product', header: t('acc.product'), slot: 'primary', cell: ({ account }) => name('product', account.productCode) },
    { id: 'matures', header: t('dep.matures'), slot: 'metaEnd', cell: ({ deposit }) => (deposit ? formatDate(deposit.maturityDate, language) : '') },
    { id: 'principal', header: t('dep.principal'), align: 'end', slot: 'amount', cell: ({ account }) => <strong><Money value={account.ledgerBalance} currency={account.currency} /></strong> },
    { id: 'status', header: t('acc.status'), slot: 'status', cell: ({ account }) => <StatusWord code={account.status} /> },
  ]
  return (
    <Section title={t('deposits')} note={t('deposits.count', { count: rows.length })} actions={action} flush={rows.length > 0}>
      {rows.length === 0 ? <p>{t('deposits.empty')}</p> : <LedgerTable caption={t('deposits')} columns={columns} rows={rows} rowKey={(row) => row.account.accountNo} rowName={(row) => formatAccountNo(row.account.accountNo)} onOpen={(row) => navigate(to(row))} />}
    </Section>
  )
}

interface LoanRow {
  account: Account
  loan: Loan | undefined
}

/** Everyone who sees accounts sees what is owed. Instalments and arrears need access to loans. */
function Loans({ accounts }: PartProps) {
  const t = useT(customers)
  const name = useNames()
  const language = useLanguage()
  const { can } = useSession()
  const sees = can('loan:read') || can('loan:repay')
  const query = useCollected('customer loans', numbersOf(accounts), readLoans, sees && accounts.length > 0)
  const rows: LoanRow[] = accounts.map((account) => ({ account, loan: query.data?.find(({ accountNo }) => accountNo === account.accountNo) }))
  const to = ({ account }: LoanRow) => (sees && findRoute(`/loans/${account.accountNo}`) ? `/loans/${account.accountNo}` : `/accounts/${account.accountNo}`)
  const columns: readonly Column<LoanRow>[] = [
    { id: 'number', header: t('loan.number'), slot: 'meta', cell: (row) => <Identifier value={row.account.accountNo} to={to(row)} /> },
    { id: 'product', header: t('acc.product'), slot: 'primary', cell: ({ account }) => name('product', account.productCode) },
    ...(sees
      ? [
          {
            id: 'due',
            header: t('loan.due'),
            slot: 'metaEnd' as const,
            cell: ({ loan }: LoanRow) => (loan ? (loan.oldestDueDate ? t('loan.unpaid', { count: loan.dueCount, date: formatDate(loan.oldestDueDate, language) }) : t('loan.nothingDue')) : ''),
          },
        ]
      : []),
    { id: 'outstanding', header: t('loan.outstanding'), align: 'end', slot: 'amount', cell: ({ account }) => <strong><Money value={account.ledgerBalance} currency={account.currency} /></strong> },
    { id: 'status', header: t('acc.status'), slot: 'status', cell: ({ account }) => <StatusWord code={account.status} /> },
  ]
  return (
    <Section title={t('loans')} note={rows.length > 0 && !sees ? t('loans.partly') : t('loans.count', { count: rows.length })} flush={rows.length > 0}>
      {rows.length === 0 ? <p>{t('loans.empty')}</p> : <LedgerTable caption={t('loans')} columns={columns} rows={rows} rowKey={(row) => row.account.accountNo} rowName={(row) => formatAccountNo(row.account.accountNo)} onOpen={(row) => navigate(to(row))} />}
    </Section>
  )
}

export function Activity({ accounts }: { accounts: readonly Account[] }) {
  const t = useT(customers)
  const { can } = useSession()
  const account = accounts.find((one) => isTransactional(one) && one.status !== 'CLOSED')
  const visible = can('journal:read') && account !== undefined
  const query = useRead('journals', { accountNo: account?.accountNo, size: RECENT }, { when: visible })
  if (!visible) return null
  return (
    <Section title={t('activity')} note={formatAccountNo(account.accountNo)} actions={<LinkButton to={`/journal?account=${account.accountNo}`}>{t('activity.all')}</LinkButton>} flush>
      <Ready query={query}>{({ items }) => (items.length ? <JournalTable rows={items} onOpen={(row) => navigate(`/journal/${row.reference}`)} /> : <EmptyState title={t('activity.empty')} />)}</Ready>
    </Section>
  )
}

interface RelationshipProps {
  file: CustomerDetail
  accounts: readonly Account[]
  /** Next steps of the person who serves the customer. */
  openAccount?: ReactNode
  placeDeposit?: ReactNode
}

/** Everything the customer has with the bank: accounts, deposits, loans, and their totals. */
export function Relationship({ file, accounts, openAccount, placeDeposit }: RelationshipProps) {
  const t = useT(customers)
  const deposits = accounts.filter(({ kind }) => kind === 'TERM_DEPOSIT')
  const loans = accounts.filter(({ kind }) => kind === 'LOAN')
  return (
    <>
      <Accounts accounts={accounts.filter(isTransactional)} action={openAccount} />
      <Deposits accounts={deposits} action={placeDeposit} />
      <Loans accounts={loans} />
      {accounts.length > 0 && (
        <Section title={t('position')} note={t('position.note')}>
          <Facts
            items={[
              ...file.deposits.map(({ currency, amount }) => ({ label: t('position.deposits', { currency }), value: <strong><Money value={amount} currency={currency} /></strong> })),
              { label: t('position.loans'), value: <strong><Money value={file.loansOutstandingIdr} currency="IDR" /></strong> },
            ]}
          />
        </Section>
      )}
    </>
  )
}
