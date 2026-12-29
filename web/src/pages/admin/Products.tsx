import catalogue from '@contracts/catalog/products.json'
import { admin } from '@/i18n/admin.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatMoneyWithSymbol, isZero } from '@/lib/money'
import { Facts } from '@/ui/Facts'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { Section } from '@/ui/Sheet'
import styles from './Admin.module.css'
import { Named } from './Named'
import { formatPercent } from './values'

type Product = (typeof catalogue.products)[number]
type Transactional = Extract<Product, { rateTiers: unknown }>
type TermDeposit = Extract<Product, { minPlacement: string }>
type Loan = Extract<Product, { penaltyRate: string }>

const accounts = catalogue.products.filter((product): product is Transactional => 'rateTiers' in product)
const deposits = catalogue.products.filter((product): product is TermDeposit => 'minPlacement' in product)
const loans = catalogue.products.filter((product): product is Loan => 'penaltyRate' in product)

function Accounts() {
  const t = useT(admin)
  const name = useNames()
  /** The lowest tier starts at zero, so its rate stands without a balance. */
  const tiers = ({ rateTiers, currencies }: Transactional) =>
    rateTiers.map(({ minBalance, rate }) => (
      <span key={minBalance} className="nowrap" style={{ display: 'block' }}>
        {isZero(minBalance) ? formatPercent(rate) : t('rate.from', { rate: formatPercent(rate), balance: formatMoneyWithSymbol(minBalance, currencies[0]!) })}
      </span>
    ))
  const monthly = ({ monthlyFee, currencies }: Transactional) => (isZero(monthlyFee) ? t('fee.free') : <Money value={monthlyFee} currency={currencies[0]!} symbol />)
  const columns: readonly Column<Transactional>[] = [
    { id: 'product', header: t('col.product'), slot: 'primary', cell: ({ code }) => <strong>{name('product', code)}</strong> },
    { id: 'currencies', header: t('col.currencies'), slot: 'amount', cell: ({ currencies }) => currencies.join(', ') },
    { id: 'rate', header: t('col.rate'), slot: 'meta', cell: tiers },
    { id: 'monthly', header: t('col.monthly'), align: 'end', slot: 'status', brief: (product) => <Named label={t('col.monthly')}>{monthly(product)}</Named>, cell: monthly },
  ]
  const { inactiveAfterDays, dormantAfterDays } = accounts[0]!
  return (
    <Section title={t('savings')} note={t('savings.note')} flush>
      <LedgerTable caption={t('savings')} columns={columns} rows={accounts} rowKey={({ code }) => code} rowName={({ code }) => name('product', code)} />
      <p className={styles.under}>{t('savings.explain', { inactive: inactiveAfterDays, dormant: dormantAfterDays })}</p>
    </Section>
  )
}

function Deposits() {
  const t = useT(admin)
  const name = useNames()
  const columns: readonly Column<TermDeposit>[] = [
    { id: 'product', header: t('col.product'), slot: 'primary', cell: ({ code }) => <strong>{name('product', code)}</strong> },
    { id: 'minimum', header: t('col.minimum'), align: 'end', slot: 'meta', brief: ({ minPlacement }) => `${t('col.minimum')} ${formatMoneyWithSymbol(minPlacement, 'IDR')}`, cell: ({ minPlacement }) => <Money value={minPlacement} currency="IDR" symbol /> },
    { id: 'rate', header: t('col.rate'), align: 'end', slot: 'amount', cell: ({ rate }) => formatPercent(rate) },
  ]
  return (
    <Section title={t('deposits')} note={t('deposits.note')} flush>
      <LedgerTable caption={t('deposits')} columns={columns} rows={deposits} rowKey={({ code }) => code} rowName={({ code }) => name('product', code)} />
    </Section>
  )
}

function Loans() {
  const t = useT(admin)
  const name = useNames()
  return loans.map((loan) => (
    <Section key={loan.code} title={t('loans')} note={t('loans.note')}>
      <Facts
        items={[
          { label: t('col.product'), value: <strong>{name('product', loan.code)}</strong> },
          { label: t('loans.principal'), value: t('loans.principal.range', { min: formatMoneyWithSymbol(loan.minPrincipal, 'IDR'), max: formatMoneyWithSymbol(loan.maxPrincipal, 'IDR') }) },
          { label: t('loans.term'), value: t('term.range', { min: loan.minTermMonths, max: loan.maxTermMonths }) },
          { label: t('loans.rate'), value: formatPercent(loan.rate) },
          { label: t('loans.penalty'), value: formatPercent(loan.penaltyRate) },
          { label: t('loans.provision'), value: formatPercent(loan.provisionFeeRate) },
        ]}
      />
    </Section>
  ))
}

export function Products() {
  return (
    <>
      <Accounts />
      <Deposits />
      <Loans />
    </>
  )
}
