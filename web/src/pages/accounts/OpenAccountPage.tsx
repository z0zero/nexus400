import { readFresh } from '@/data/query'
import { useSession } from '@/data/session'
import { accounts } from '@/i18n/accounts.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatDecimal, formatMoneyWithSymbol } from '@/lib/money'
import { navigate, useLocation } from '@/lib/router'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select, TextInput } from '@/ui/Field'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useGiven, useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { StatusWord } from '@/ui/StatusWord'
import { CustomerCombobox, useCustomer } from './CustomerCombobox'
import { openingDesk } from './desk'
import { ACCOUNT_PRODUCTS, checkOpening, productOf, type AccountProduct } from './rules'

const FORM = 'opening'

type Tier = AccountProduct['rateTiers'][number]

/** Interest by balance, as the customer reads it on the price list. */
function Tiers({ product, currency }: { product: AccountProduct; currency: string }) {
  const t = useT(accounts)
  const columns: readonly Column<Tier>[] = [
    { id: 'from', header: t('open.tier.from'), align: 'end', slot: 'primary', width: '50%', cell: (row) => formatMoneyWithSymbol(row.minBalance, currency) },
    { id: 'rate', header: t('open.tier.rate'), align: 'end', slot: 'amount', cell: (row) => `${formatDecimal(row.rate, 2)}%` },
  ]
  return <LedgerTable caption={t('open.tiers.table')} columns={columns} rows={product.rateTiers} rowKey={(row) => row.minBalance} rowName={(row) => row.minBalance} tabular />
}

export default function OpenAccountPage() {
  const t = useT(accounts)
  const name = useNames()
  const { user } = useSession()
  const { query } = useLocation()
  const branch = user?.branch ?? ''
  const desk = openingDesk(user?.userId ?? '')
  const work = useWork({
    desk,
    operation: 'ACCOUNT_OPEN',
    payload: (draft) => ({ cifNo: draft.customer.trim(), productCode: draft.product, branch, currency: draft.currency as 'IDR' }),
    async check(draft, client) {
      const cifNo = draft.customer.trim()
      return checkOpening(draft, /^\d{10}$/.test(cifNo) ? await readFresh(client, 'customers/{cifNo}', { cifNo }) : undefined)
    },
    onPosted: ({ result }) => navigate(`/accounts/${result?.accountNo ?? ''}?opened=1`),
  })
  useGiven(desk, 'customer', query.get('cif') ?? undefined)
  const { draft, change, errorOf, readOnly } = work
  const { data: customer } = useCustomer(draft.customer)
  const product = productOf(draft.product) ?? ACCOUNT_PRODUCTS[0]!
  const { currency } = draft
  const policy = usePolicy('ACCOUNT_OPEN')
  const id = (field: keyof typeof draft | 'branch') => `${FORM}-${field}`
  const facts = [
    { label: t('col.number'), value: t('open.number', { start: `${branch}-${product.numberClass}` }) },
    { label: t('open.balance'), value: formatMoneyWithSymbol('0.00', currency) },
    { label: t('open.fee'), value: formatMoneyWithSymbol(product.monthlyFee, currency) },
    { label: t('idle'), value: t('open.idle', { inactive: product.inactiveAfterDays, dormant: formatDecimal(String(product.dormantAfterDays), 0) }) },
  ]
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('open.title')}
      code="NXACC04"
      sub={t('open.sub')}
      back="/accounts"
      resting={t('open.message')}
      reviewLabel={t('open.review')}
      review={
        customer && {
          title: t('open.reviewTitle'),
          post: t('open'),
          policy,
          note: t('open.note'),
          facts: [
            { label: t('col.customer'), value: customer.name },
            { label: t('open.cif'), value: customer.cifNo },
            { label: t('col.product'), value: <strong>{name('product', product.code)}</strong> },
            { label: t('col.currency'), value: currency },
            { label: t('col.branch'), value: `${name('branch', branch)} ${branch}` },
            ...facts,
          ],
        }
      }
      aside={
        <>
          <EffectBlock title={t('open.effect')}>
            <Facts layout="pairs" items={[{ label: t('col.customer'), value: customer?.name ?? t('open.waiting') }, ...facts]} />
          </EffectBlock>
          <EffectBlock title={t('open.tiers')} flush>
            <Tiers product={product} currency={currency} />
          </EffectBlock>
          <PolicyNote policy={policy} note={t('open.note')} />
        </>
      }
    >
      <FieldRow
        id={id('customer')}
        label={t('col.customer')}
        error={errorOf('customer')}
        hint={
          customer && (
            <>
              {customer.name}, {name('branch', customer.branch)} {customer.status !== 'ACTIVE' && <StatusWord code={customer.status} />}
            </>
          )
        }
      >
        <CustomerCombobox id={id('customer')} label={t('col.customer')} hinted={customer !== undefined} invalid={errorOf('customer') !== undefined} readOnly={readOnly} value={draft.customer} onChange={(value) => change({ customer: value })} />
      </FieldRow>
      <FieldRow id={id('product')} label={t('col.product')}>
        <Select
          id={id('product')}
          disabled={readOnly}
          value={draft.product}
          onChange={(event) => {
            const next = productOf(event.target.value)
            change({ product: event.target.value, currency: next?.currencies.includes(currency) ? currency : (next?.currencies[0] ?? 'IDR') })
          }}
        >
          {ACCOUNT_PRODUCTS.map(({ code }) => (
            <option key={code} value={code}>
              {name('product', code)}
            </option>
          ))}
        </Select>
      </FieldRow>
      <FieldRow id={id('currency')} label={t('col.currency')}>
        <Select id={id('currency')} disabled={readOnly} value={currency} onChange={(event) => change({ currency: event.target.value })}>
          {product.currencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </Select>
      </FieldRow>
      <FieldRow id={id('branch')} label={t('col.branch')} hint={t('open.branch.hint')}>
        <TextInput id={id('branch')} hinted readOnly value={`${name('branch', branch)} ${branch}`} />
      </FieldRow>
    </WorkPage>
  )
}
