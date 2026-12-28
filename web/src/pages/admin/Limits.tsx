import limits from '@contracts/catalog/limits.json'
import { authorityOf } from '@/data/catalog'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatMoney, formatMoneyWithSymbol, isZero } from '@/lib/money'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Section } from '@/ui/Sheet'
import styles from './Admin.module.css'
import { Named } from './Named'
import { STAFF_ROLES } from './rights'

const CURRENCIES = Object.keys(limits.roleAuthority)
/** Roles without any limit of their own never post alone, so they stand in no row. */
const WITH_LIMIT = STAFF_ROLES.filter((role) => CURRENCIES.some((currency) => !isZero(authorityOf(role, currency))))

function OwnLimits() {
  const t = useT(admin)
  const name = useNames()
  const columns: readonly Column<string>[] = [
    { id: 'role', header: t('col.role'), slot: 'primary', cell: (role) => <strong>{name('role', role)}</strong> },
    ...CURRENCIES.map((currency, index) => ({
      id: currency,
      header: currency,
      align: 'end' as const,
      slot: index === 0 ? ('amount' as const) : ('meta' as const),
      brief: (role: string) => !isZero(authorityOf(role, currency)) && <span className="nowrap">{formatMoneyWithSymbol(authorityOf(role, currency), currency)}</span>,
      cell: (role: string) => (isZero(authorityOf(role, currency)) ? t('authority.none') : <Money value={authorityOf(role, currency)} currency={currency} />),
    })),
  ]
  return (
    <Section title={t('authority')} note={t('authority.note')} flush>
      <LedgerTable caption={t('authority')} columns={columns} rows={WITH_LIMIT} rowKey={(role) => role} rowName={(role) => name('role', role)} />
      <p className={styles.under}>{t('authority.explain')}</p>
    </Section>
  )
}

function TillDifference() {
  const t = useT(admin)
  const name = useNames()
  type Row = [role: string, amount: string]
  const columns: readonly Column<Row>[] = [
    { id: 'role', header: t('col.role'), slot: 'primary', cell: ([role]) => <strong>{name('role', role)}</strong> },
    { id: 'amount', header: 'IDR', align: 'end', slot: 'amount', cell: ([, amount]) => <Money value={amount} currency="IDR" /> },
  ]
  return (
    <Section title={t('till')} note={t('till.note')} flush>
      <LedgerTable caption={t('till')} columns={columns} rows={Object.entries(limits.tillDifferenceAuthority)} rowKey={([role]) => role} rowName={([role]) => name('role', role)} />
      <p className={styles.under}>{t('till.explain')}</p>
    </Section>
  )
}

function Channels() {
  const t = useT(admin)
  const name = useNames()
  const columns: readonly Column<(typeof limits.channelLimits)[number]>[] = [
    { id: 'channel', header: t('col.channel'), slot: 'primary', cell: ({ channel }) => <strong>{name('channel', channel)}</strong> },
    { id: 'operation', header: t('col.operation'), slot: 'meta', cell: ({ operation }) => (operation === '*' ? t('channels.all') : name('op', operation)) },
    { id: 'once', header: t('col.once'), align: 'end', slot: 'status', brief: ({ perTransaction }) => <Named label={t('col.once')}>{formatMoney(perTransaction, 'IDR')}</Named>, cell: ({ perTransaction, currency }) => <Money value={perTransaction} currency={currency} /> },
    { id: 'day', header: t('col.day'), align: 'end', slot: 'status', brief: ({ daily }) => <Named label={t('col.day')}>{formatMoney(daily, 'IDR')}</Named>, cell: ({ daily, currency }) => <Money value={daily} currency={currency} /> },
  ]
  return (
    <Section title={t('channels')} note={t('channels.note')} flush>
      <LedgerTable caption={t('channels')} columns={columns} rows={limits.channelLimits} rowKey={({ channel }) => channel} rowName={({ channel }) => name('channel', channel)} />
      <p className={styles.under}>{t('channels.explain')}</p>
    </Section>
  )
}

function Rails() {
  const t = useT(admin)
  const fee = (amount: string) => (isZero(amount) ? t('fee.free') : formatMoney(amount, 'IDR'))
  const columns: readonly Column<(typeof limits.rails)[number]>[] = [
    { id: 'rail', header: t('col.rail'), slot: 'primary', cell: (rail) => <strong>{rail.name}</strong> },
    { id: 'from', header: t('col.from'), align: 'end', slot: 'status', brief: ({ minAmount }) => <Named label={t('col.from')}>{formatMoney(minAmount, 'IDR')}</Named>, cell: ({ minAmount }) => <Money value={minAmount} currency="IDR" /> },
    { id: 'to', header: t('col.to'), align: 'end', slot: 'status', brief: ({ maxAmount }) => <Named label={t('col.to')}>{formatMoney(maxAmount, 'IDR')}</Named>, cell: ({ maxAmount }) => <Money value={maxAmount} currency="IDR" /> },
    { id: 'fee', header: t('col.fee'), align: 'end', slot: 'amount', brief: (rail) => (isZero(rail.fee) ? fee(rail.fee) : `${t('col.fee')} ${fee(rail.fee)}`), cell: (rail) => fee(rail.fee) },
  ]
  return (
    <Section title={t('rails')} note={t('rails.note')} flush>
      <LedgerTable caption={t('rails')} columns={columns} rows={limits.rails} rowKey={({ rail }) => rail} rowName={(rail) => rail.name} />
    </Section>
  )
}

function Fees() {
  const t = useT(admin)
  type Fee = (typeof limits.fees)[number]
  const nameOf = ({ code }: Fee) => t(`fee.${code}` as 'fee.PAYROLL_LINE')
  const columns: readonly Column<Fee>[] = [
    { id: 'operation', header: t('col.operation'), slot: 'primary', cell: (fee) => <strong>{nameOf(fee)}</strong> },
    { id: 'fee', header: t('col.fee'), align: 'end', slot: 'amount', cell: ({ amount, currency }) => (isZero(amount) ? t('fee.free') : <Money value={amount} currency={currency} />) },
  ]
  return (
    <Section title={t('fees')} note={t('fees.note')} flush>
      <LedgerTable caption={t('fees')} columns={columns} rows={limits.fees} rowKey={({ code }) => code} rowName={nameOf} />
    </Section>
  )
}

export function Limits() {
  return (
    <>
      <OwnLimits />
      <TillDifference />
      <Channels />
      <Rails />
      <Fees />
    </>
  )
}
