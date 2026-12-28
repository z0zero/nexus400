import { useState, type ReactNode } from 'react'
import type { PageProps } from '@/app/area'
import type { AccountDetail, DataOf } from '@/data/contract'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { addDays } from '@/lib/dates'
import { accounts } from '@/i18n/accounts.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatAccountNo, formatDate, formatDateTime } from '@/lib/format'
import { useKeys, type KeyAction } from '@/lib/keys'
import { formatDecimal } from '@/lib/money'
import { href, navigate, useLocation } from '@/lib/router'
import { startTransferFrom } from '@/pages/transfer/desk'
import { AccessNote, useAccess, type Access } from '@/ui/Access'
import { Button, ButtonRow, LinkButton } from '@/ui/Button'
import { DayScale } from '@/ui/DayScale'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Position } from '@/ui/Position'
import { isTransactional, obstacleOf } from '@/ui/posting/checks'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { AccountStatus } from './AccountStatus'
import { Allowed } from './Allowed'
import { CloseDialog } from './CloseDialog'
import { useObligations, type Hold, type Obligations, type VirtualAccount } from './obligations'
import { OpenRequests } from './OpenRequests'
import { idleCount, productOf, rateOf } from './rules'
import { CloseVirtualAccountDialog, OpenVirtualAccountDialog, PlaceHoldDialog, ReactivateDialog, ReleaseHoldDialog, RestrictDialog } from './Services'
import { movementsOf } from './statement'
import { StatementTable } from './StatementTable'
import styles from './Accounts.module.css'

/** Days of entries on this page. The statement has the rest. */
const RECENT_DAYS = 31
const RECENT_LINES = 5

type Service =
  | { kind: 'RESTRICT' | 'REACTIVATE' | 'CLOSE' | 'HOLD' | 'OPEN_VA' }
  | { kind: 'RELEASE'; hold: Hold }
  | { kind: 'CLOSE_VA'; item: VirtualAccount }

interface PartProps {
  account: AccountDetail
  businessDate: string
  access: Access
  serve: (service: Service) => void
}

function Today({ account, businessDate }: PartProps) {
  const t = useT(accounts)
  const query = useRead('accounts/{accountNo}/statement', { accountNo: account.accountNo, from: businessDate, to: businessDate })
  return (
    <Section title={t('position')} note={t('position.note')}>
      <Ready query={query}>
        {(statement) => <Position currency={account.currency} terms={movementsOf(statement).map((movement) => ({ ...movement, label: t(movement.label) }))} total={{ label: t('current'), value: account.ledgerBalance }} />}
      </Ready>
    </Section>
  )
}

function Holds({ account, access, serve, held }: PartProps & { held: Obligations }) {
  const t = useT(accounts)
  const language = useLanguage()
  const { users } = useSession()
  const person = (userId: string) => users.find((user) => user.userId === userId)?.name ?? userId
  const { holds } = held
  const active = holds.filter(({ status }) => status === 'ACTIVE')
  const debit = obstacleOf(account, 'DEBIT')
  const canPlace = access.allowed && debit !== 'CLOSED' && debit !== 'RESTRICTED'
  const columns: readonly Column<Hold>[] = [
    { id: 'hold', header: t('hold.id'), slot: 'metaEnd', cell: (row) => <Identifier value={row.holdId} /> },
    { id: 'reason', header: t('hold.reason'), slot: 'primary', cell: (row) => row.reason },
    { id: 'placed', header: t('hold.placedBy'), slot: 'meta', cell: (row) => `${person(row.placedBy)}, ${formatDateTime(row.placedAt, language)}` },
    { id: 'amount', header: t('hold.amount', { currency: account.currency }), align: 'end', slot: 'amount', cell: (row) => <strong><Money value={row.amount} currency={account.currency} /></strong> },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => (row.status === 'ACTIVE' ? <StatusWord code="ACTIVE" /> : <StatusWord code="CLOSED" word={t('hold.RELEASED')} />) },
    ...(access.allowed
      ? [{ id: 'release', header: t('hold.release'), slot: 'action' as const, cell: (row: Hold) => row.status === 'ACTIVE' && <Button aria-label={`${t('hold.release')}, ${row.holdId}`} onClick={() => serve({ kind: 'RELEASE', hold: row })}>{t('hold.release')}</Button> }]
      : []),
  ]
  return (
    <Section title={t('holds')} note={t('holds.count', { count: active.length })} actions={canPlace && <Button onClick={() => serve({ kind: 'HOLD' })}>{t('hold.place')}</Button>} flush={holds.length > 0}>
      {holds.length > 0 ? <LedgerTable caption={t('holds')} columns={columns} rows={holds} rowKey={(row) => row.holdId} rowName={(row) => row.holdId} /> : <p>{t(access.allowed && !canPlace && debit === 'RESTRICTED' ? 'holds.restricted' : 'holds.none')}</p>}
    </Section>
  )
}

function Available({ account, held }: { account: AccountDetail; held: Obligations }) {
  const t = useT(accounts)
  return (
    <Section title={t('available')} note={t(obstacleOf(account, 'DEBIT') === undefined ? 'available.note' : 'available.blocked')}>
      <Position
        currency={account.currency}
        terms={[
          { label: t('current'), value: account.ledgerBalance },
          { label: t('holds.active', { count: held.holds.filter(({ status }) => status === 'ACTIVE').length }), value: account.holdBalance, sign: '\u2212' },
          { label: t('minimum'), value: account.minBalance, sign: '\u2212' },
        ]}
        total={{ label: t('available'), value: account.availableBalance }}
      />
    </Section>
  )
}

function Activity({ account, businessDate, access, serve }: PartProps) {
  const t = useT(accounts)
  const language = useLanguage()
  const count = idleCount(account, businessDate)
  if (!count) return null
  const idle = account.status === 'INACTIVE' || account.status === 'DORMANT'
  const dormant = account.status === 'DORMANT'
  const days = (value: number) => formatDecimal(String(value), 0)
  const limit = (after: number, on: string, coming: string, set: boolean) => ({ day: after + 1, title: set ? t('idle.passed', { days: days(after) }) : coming, detail: formatDate(on, language) })
  // A credit starts the count again but leaves an inactive account inactive. Then that limit lies neither behind nor ahead.
  const credited = account.status === 'INACTIVE' && count.day <= count.inactiveAfter
  return (
    <Section title={t('idle')} note={t('idle.note')} actions={idle && access.allowed && <Button aria-label={t('reactivate')} onClick={() => serve({ kind: 'REACTIVATE' })}>{t('reactivate.short')}</Button>}>
      <div className={styles.stack}>
        <Facts
          items={[
            { label: t('idle.last'), value: formatDate(count.since, language) },
            { label: t('idle.day'), value: <strong>{days(count.day)}</strong> },
            account.reactivatedOn !== null && { label: t('idle.reactivated'), value: formatDate(account.reactivatedOn, language) },
          ]}
        />
        <DayScale
          label={t('idle.scale')}
          day={count.day}
          stops={[
            { day: 1, title: t('idle.start'), detail: t('idle.dayNo', { day: '1' }) },
            ...(credited ? [] : [limit(count.inactiveAfter, count.inactiveOn, t('idle.inactive'), idle)]),
            limit(count.dormantAfter, count.dormantOn, t('idle.dormant'), dormant),
          ]}
        />
        <p className="help">{t(dormant ? 'idle.help.DORMANT' : idle ? 'idle.help.INACTIVE' : 'idle.help.ACTIVE', { inactive: days(count.inactiveAfter), dormant: days(count.dormantAfter) })}</p>
      </div>
    </Section>
  )
}

function Latest({ account, businessDate }: PartProps) {
  const t = useT(accounts)
  const query = useRead('accounts/{accountNo}/statement', { accountNo: account.accountNo, from: addDays(businessDate, -(RECENT_DAYS - 1)), to: businessDate })
  const count = query.data?.lines.length ?? 0
  return (
    <Section title={t('latest')} note={query.data && t('latest.count', { count, days: RECENT_DAYS })} actions={<LinkButton to={`/accounts/${account.accountNo}/statement`}>{t('latest.all')}</LinkButton>} flush={count > 0}>
      <Ready query={query}>{(statement) => (count > 0 ? <StatementTable statement={statement} latest={RECENT_LINES} /> : <p>{t('latest.none', { days: RECENT_DAYS })}</p>)}</Ready>
    </Section>
  )
}

interface Linked {
  accountNo: string
  kind: 'deposit' | 'loan'
  amount: string
  date: string | null
  status: ReactNode
  to: string
}

function LinkedProducts({ held }: { held: Obligations }) {
  const t = useT(accounts)
  const language = useLanguage()
  const rows: Linked[] = [
    ...held.deposits.map((deposit) => ({
      accountNo: deposit.accountNo,
      kind: 'deposit' as const,
      amount: deposit.principal,
      date: deposit.maturityDate,
      status: deposit.status === 'ACTIVE' ? <StatusWord code="ACTIVE" /> : <StatusWord code="CLOSED" word={t(`deposit.${deposit.status}`)} />,
      to: `/deposits/${deposit.accountNo}`,
    })),
    ...held.loans.map((loan) => ({
      accountNo: loan.accountNo,
      kind: 'loan' as const,
      amount: loan.outstanding,
      date: loan.oldestDueDate,
      status: <StatusWord code={loan.status} />,
      to: `/loans/${loan.accountNo}`,
    })),
  ]
  const columns: readonly Column<Linked>[] = [
    { id: 'number', header: t('col.number'), slot: 'meta', cell: (row) => <Identifier value={row.accountNo} to={row.to} /> },
    { id: 'kind', header: t('linked.kind'), slot: 'primary', cell: (row) => t(`linked.${row.kind}`) },
    { id: 'date', header: t('linked.date'), slot: 'metaEnd', cell: (row) => (row.date ? formatDate(row.date, language) : t('linked.noDate')) },
    { id: 'amount', header: t('linked.amount'), align: 'end', slot: 'amount', cell: (row) => <strong><Money value={row.amount} currency="IDR" /></strong> },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => row.status },
  ]
  return (
    <Section title={t('linked')} note={t('linked.count', { count: rows.length })} flush={rows.length > 0}>
      {rows.length > 0 && <LedgerTable caption={t('linked')} columns={columns} rows={rows} rowKey={(row) => row.accountNo} rowName={(row) => formatAccountNo(row.accountNo)} onOpen={(row) => navigate(row.to)} />}
      {rows.length === 0 && <p>{t('linked.none')}</p>}
      {!held.seesLoans && <p className={rows.length > 0 ? styles.cut : 'help'}>{t('linked.loansHidden')}</p>}
    </Section>
  )
}

function VirtualAccounts({ account, access, serve, held }: PartProps & { held: Obligations }) {
  const t = useT(accounts)
  const canOpen = access.allowed && obstacleOf(account, 'CREDIT') === undefined
  const active = held.virtualAccounts.filter(({ status }) => status === 'ACTIVE')
  const columns: readonly Column<VirtualAccount>[] = [
    { id: 'number', header: t('va.number'), slot: 'meta', cell: (row) => <Identifier value={row.vaNo} /> },
    { id: 'name', header: t('va.name'), slot: 'primary', cell: (row) => row.name },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} /> },
    ...(access.allowed ? [{ id: 'close', header: t('va.close'), slot: 'action' as const, cell: (row: VirtualAccount) => row.status === 'ACTIVE' && <Button aria-label={`${t('va.close')}, ${row.vaNo}`} onClick={() => serve({ kind: 'CLOSE_VA', item: row })}>{t('va.closeShort')}</Button> }] : []),
  ]
  return (
    <Section title={t('va')} note={t('va.count', { count: active.length })} actions={canOpen && <Button aria-label={`${t('va.new')}, ${t('va.open')}`} onClick={() => serve({ kind: 'OPEN_VA' })}>{t('va.new')}</Button>} flush={held.virtualAccounts.length > 0}>
      {held.virtualAccounts.length > 0 ? <LedgerTable caption={t('va')} columns={columns} rows={held.virtualAccounts} rowKey={(row) => row.vaNo} rowName={(row) => row.vaNo} /> : <p>{t('va.none')}</p>}
      {!held.complete && <p className={held.virtualAccounts.length > 0 ? styles.cut : 'help'}>{t('va.cut')}</p>}
    </Section>
  )
}

function Details({ account, access, serve }: Omit<PartProps, 'businessDate'>) {
  const t = useT(accounts)
  const name = useNames()
  const language = useLanguage()
  const product = productOf(account.productCode)
  const open = account.status !== 'CLOSED'
  return (
    <Section title={t('details')} actions={access.allowed && open && product && <Button onClick={() => serve({ kind: 'CLOSE' })}>{t('close')}</Button>}>
      <Facts
        items={[
          { label: t('col.customer'), value: <a href={href(`/customers/${account.cifNo}`)}>{account.customerName}</a> },
          { label: t('details.cif'), value: <Identifier value={account.cifNo} /> },
          { label: t('col.product'), value: name('product', account.productCode) },
          { label: t('col.branch'), value: name('branch', account.branch) },
          { label: t('details.opened'), value: formatDate(account.openedOn, language) },
          account.closedOn !== null && { label: t('details.closed'), value: formatDate(account.closedOn, language) },
          product && open && { label: t('details.rate'), value: t('details.ratePerYear', { rate: formatDecimal(rateOf(account), 2) }) },
          open && isTransactional(account) && { label: t('details.accrued', { currency: account.currency }), value: <Money value={account.accruedPosted} currency={account.currency} /> },
          product && open && { label: t('details.fee', { currency: account.currency }), value: <Money value={product.monthlyFee} currency={account.currency} /> },
          { label: t('details.gl'), value: `GL ${account.controlGl}, ${name('gl', account.controlGl)}` },
        ]}
      />
    </Section>
  )
}

function useMessage(account: AccountDetail | undefined, businessDate: string | undefined): Message | undefined {
  const t = useT(accounts)
  const { query } = useLocation()
  if (!account) return undefined
  if (query.has('opened') && account.openedOn === businessDate) return { text: t('message.opened', { number: formatAccountNo(account.accountNo) }), tone: 'ok' }
  if (!isTransactional(account)) return { text: t(account.kind === 'LOAN' ? 'message.loan' : 'message.deposit') }
  const debit = obstacleOf(account, 'DEBIT')
  const credit = obstacleOf(account, 'CREDIT')
  if (debit === 'CLOSED') return { text: t('message.CLOSED') }
  if (!debit && !credit) return { text: t('message.free') }
  return { text: t(debit && credit ? 'message.both' : debit ? 'message.debit' : 'message.credit'), tone: 'wait' }
}

function Sections({ account, day }: { account: AccountDetail; day: DataOf<'system/business-day'> }) {
  const t = useT(accounts)
  const name = useNames()
  const { user, can } = useSession()
  const access = useAccess('account:status', account.branch)
  const held = useObligations(account)
  const [service, serve] = useState<Service>()
  const { accountNo } = account
  const { businessDate } = day
  const transactional = isTransactional(account)
  const open = account.status !== 'CLOSED'
  const idle = account.status === 'INACTIVE' || account.status === 'DORMANT'
  const debit = obstacleOf(account, 'DEBIT')
  const transfers = can('transfer:post') && transactional && debit === undefined
  const statement = () => navigate(`/accounts/${accountNo}/statement`)
  usePrimaryAction(
    transfers
      ? {
          label: t('transfer'),
          run: () => {
            startTransferFrom(user?.userId ?? '', formatAccountNo(accountNo))
            navigate('/transfer')
          },
        }
      : access.allowed && idle
        ? { label: t('reactivate'), run: () => serve({ kind: 'REACTIVATE' }) }
        : undefined,
  )
  const holdKey: readonly KeyAction[] = access.allowed && transactional && debit !== 'CLOSED' && debit !== 'RESTRICTED' ? [{ key: 'F6', label: t('hold.place'), run: () => serve({ kind: 'HOLD' }) }] : []
  useKeys([...holdKey, { key: 'F8', label: t('statement'), run: statement }])
  const part = { account, businessDate, access, serve }
  const holdIds = held.holds.filter(({ status }) => status === 'ACTIVE').map(({ holdId }) => holdId)
  const close = () => serve(undefined)
  return (
    <>
      <Sheet>
        <Today {...part} />
        {transactional && open && held.ready && <Available account={account} held={held} />}
        <OpenRequests numbers={[accountNo, ...holdIds]} />
        {transactional && (
          <Section
            title={t('allowed')}
            note={account.restriction === 'NONE' ? t('allowed.none') : name('restriction', account.restriction)}
            actions={access.allowed && open && <Button aria-label={t('restrict')} onClick={() => serve({ kind: 'RESTRICT' })}>{t('restrict.short')}</Button>}
            flush
          >
            <Allowed account={account} />
          </Section>
        )}
        {transactional && held.ready && (open || held.holds.length > 0) && <Holds {...part} held={held} />}
        <Latest {...part} />
        {transactional && <Activity {...part} />}
        {transactional && held.ready && <LinkedProducts held={held} />}
        {transactional && held.ready && account.currency === 'IDR' && (open || held.virtualAccounts.length > 0) && <VirtualAccounts {...part} held={held} />}
        <Details {...part} />
        {!access.allowed && transactional && open && (
          <Section title={t('services')} note={t('services.note')}>
            <AccessNote access={access} />
          </Section>
        )}
      </Sheet>
      {service?.kind === 'RESTRICT' && <RestrictDialog account={account} onClose={close} />}
      {service?.kind === 'REACTIVATE' && <ReactivateDialog account={account} businessDate={businessDate} onClose={close} />}
      {service?.kind === 'CLOSE' && <CloseDialog account={account} onClose={close} />}
      {service?.kind === 'HOLD' && <PlaceHoldDialog account={account} onClose={close} />}
      {service?.kind === 'RELEASE' && <ReleaseHoldDialog account={account} hold={service.hold} onClose={close} />}
      {service?.kind === 'OPEN_VA' && <OpenVirtualAccountDialog account={account} onClose={close} />}
      {service?.kind === 'CLOSE_VA' && <CloseVirtualAccountDialog item={service.item} onClose={close} />}
    </>
  )
}

export default function AccountPage({ params }: PageProps) {
  const accountNo = (params.accountNo ?? '').replaceAll('-', '')
  const t = useT(accounts)
  const name = useNames()
  const query = useRead('accounts/{accountNo}', { accountNo })
  const day = useRead('system/business-day', {})
  const account = query.data
  usePageMessage(useMessage(account, day.data?.businessDate))
  const productPage = account?.kind === 'TERM_DEPOSIT' ? `/deposits/${accountNo}` : account?.kind === 'LOAN' ? `/loans/${accountNo}` : undefined
  return (
    <Page
      title={t('account', { number: formatAccountNo(accountNo) })}
      code="NXACC02"
      sub={
        account && (
          <span className={styles.sub}>
            {t('account.sub', { customer: account.customerName, product: name('product', account.productCode), branch: name('branch', account.branch) })}
            <AccountStatus account={account} />
          </span>
        )
      }
      tools={
        account && (
          <ButtonRow>
            {productPage && <LinkButton to={productPage}>{t(account.kind === 'LOAN' ? 'account.openLoan' : 'account.openDeposit')}</LinkButton>}
            <LinkButton to={`/accounts/${accountNo}/statement`}>{t('statement')}</LinkButton>
          </ButtonRow>
        )
      }
    >
      <Ready
        query={query}
        permission="account:read"
        missing={
          <Sheet>
            <EmptyState title={t('account.missing', { number: formatAccountNo(accountNo) })} action={<LinkButton to="/accounts">{t('account.find')}</LinkButton>}>
              {t('account.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {(data) => <Ready query={day}>{(today) => <Sections account={data} day={today} />}</Ready>}
      </Ready>
    </Page>
  )
}
