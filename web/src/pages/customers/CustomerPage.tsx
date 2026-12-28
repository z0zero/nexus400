import type { PageProps } from '@/app/area'
import type { Account, CustomerDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { customers } from '@/i18n/customers.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { formatAccountNo, formatDate } from '@/lib/format'
import { navigate } from '@/lib/router'
import { JournalTable } from '@/pages/journal/JournalTable'
import { startTransferFrom } from '@/pages/transfer/desk'
import { Button, LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'

const RECENT = 5
const isTransactional = ({ kind, status }: Account) => (kind === 'SAVINGS' || kind === 'GIRO') && status !== 'CLOSED'

function Accounts({ customer }: { customer: CustomerDetail }) {
  const t = useT(customers)
  const name = useNames()
  const { user, can } = useSession()
  const query = useRead('customers/{cifNo}/accounts', { cifNo: customer.cifNo, size: 50 })
  const start = (account: Account) => {
    startTransferFrom(user?.userId ?? '', formatAccountNo(account.accountNo))
    navigate('/transfer')
  }
  const columns: readonly Column<Account>[] = [
    { id: 'number', header: t('acc.number'), slot: 'meta', cell: (row) => <Identifier value={row.accountNo} to={`/journal?account=${row.accountNo}`} /> },
    { id: 'product', header: t('acc.product'), slot: 'primary', cell: (row) => name('product', row.productCode) },
    { id: 'ledger', header: t('acc.ledger'), align: 'end', cell: (row) => <Money value={row.ledgerBalance} currency={row.currency} /> },
    { id: 'available', header: t('acc.available'), align: 'end', slot: 'amount', cell: (row) => <strong data-available={row.accountNo}><Money value={row.availableBalance} currency={row.currency} /></strong> },
    { id: 'currency', header: t('acc.currency'), slot: 'amount', cell: (row) => row.currency },
    { id: 'status', header: t('acc.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} word={row.restriction === 'NONE' ? undefined : name('restriction', row.restriction)} /> },
    ...(can('transfer:post')
      ? [
          {
            id: 'transfer',
            header: t('acc.actions'),
            slot: 'action' as const,
            cell: (row: Account) =>
              isTransactional(row) && (
                <Button onClick={() => start(row)} aria-label={`${t('acc.start')}, ${formatAccountNo(row.accountNo)}`}>
                  {t('acc.actions')}
                </Button>
              ),
          },
        ]
      : []),
  ]
  return (
    <Ready query={query} permission="account:read">
      {({ items, total }) => (
        <>
          <Section title={t('accounts')} note={t('accounts.count', { count: total })} flush>
            {total === 0 ? <EmptyState title={t('accounts.empty')} /> : <LedgerTable caption={t('accounts')} columns={columns} rows={items} rowKey={(row) => row.accountNo} rowName={(row) => formatAccountNo(row.accountNo)} />}
          </Section>
          <Activity account={items.find(isTransactional)} />
        </>
      )}
    </Ready>
  )
}

function Activity({ account }: { account: Account | undefined }) {
  const t = useT(customers)
  const { can } = useSession()
  const visible = can('journal:read') && account !== undefined
  const query = useRead('journals', { accountNo: account?.accountNo, size: RECENT }, { when: visible })
  if (!visible) return null
  return (
    <Section title={t('activity')} note={formatAccountNo(account.accountNo)} actions={<LinkButton to={`/journal?account=${account.accountNo}`}>{t('activity.all')}</LinkButton>} flush>
      <Ready query={query}>{({ items }) => (items.length ? <JournalTable rows={items} onOpen={(row) => navigate(`/journal/${row.reference}`)} /> : <EmptyState title={t('activity.empty')} />)}</Ready>
    </Section>
  )
}

export default function CustomerPage({ params }: PageProps) {
  const cifNo = params.cifNo ?? ''
  const t = useT(customers)
  const name = useNames()
  const language = useLanguage()
  const query = useRead('customers/{cifNo}', { cifNo })
  const customer = query.data
  usePageMessage(customer && { text: t('file.message', { name: customer.name, count: customer.accountCount }) })
  return (
    <Page title={customer?.name ?? t('title')} code="NXCIF02" sub={customer && t('file.sub', { cif: customer.cifNo, branch: name('branch', customer.branch) })}>
      <Ready
        query={query}
        permission="cif:read"
        missing={
          <Sheet>
            <EmptyState title={t('file.missing', { cif: cifNo })} action={<LinkButton to="/customers">{t('search.title')}</LinkButton>}>
              {t('file.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {(file) => (
          <Sheet>
            <Accounts customer={file} />
            <Section title={t('position')} note={t('position.note')}>
              <Facts
                items={[
                  ...file.deposits.map(({ currency, amount }) => ({ label: t('position.deposits', { currency }), value: <strong><Money value={amount} currency={currency} /></strong> })),
                  { label: t('position.loans'), value: <strong><Money value={file.loansOutstandingIdr} currency="IDR" /></strong> },
                ]}
              />
            </Section>
            <Section title={t('profile')}>
              <Facts
                items={[
                  { label: t('profile.status'), value: <StatusWord code={file.status} /> },
                  { label: t('profile.type'), value: name('customerType', file.type) },
                  { label: t('profile.risk'), value: name('risk', file.riskRating) },
                  { label: t('profile.opened'), value: formatDate(file.openedOn, language) },
                  { label: t('profile.email'), value: file.email },
                  { label: t('profile.phone'), value: file.phone },
                ]}
              />
            </Section>
          </Sheet>
        )}
      </Ready>
    </Page>
  )
}
