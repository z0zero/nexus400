import { useEffect, useState } from 'react'
import { createDesks } from '@/data/desk'
import type { IntentPhase } from '@/data/intent'
import { useSession } from '@/data/session'
import { useDesk } from '@/data/useDesk'
import { accounts } from '@/i18n/accounts.id'
import { useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { formatDecimal, formatMoney } from '@/lib/money'
import { navigate, useLocation } from '@/lib/router'
import { EffectBlock, EffectNote } from '@/ui/EffectBlock'
import { Facts } from '@/ui/Facts'
import { FieldRow, FormGrid, Select, TextInput } from '@/ui/Field'
import { FormSheet } from '@/ui/FormSheet'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Page } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import { intentMessage } from '@/i18n/intentMessage'
import { ACCOUNT_PRODUCTS, productOf } from './rules'
import { CustomerCombobox, useCustomer } from './CustomerCombobox'

const FORM = 'open-account'
const CUSTOMER = 'open-customer'
const EMPTY = { customer: '', product: 'SAV-REG', currency: 'IDR' }
const deskOf = createDesks('accounts.open', EMPTY)

type Tier = (typeof ACCOUNT_PRODUCTS)[number]['rateTiers'][number]

export default function OpenAccountPage() {
  const t = useT(accounts)
  const text = useText()
  const name = useNames()
  const { user } = useSession()
  const { query } = useLocation()
  const { draft, intent, change, clear } = useDesk(deskOf)
  const [problem, setProblem] = useState<string>()
  const { data: customer, fetching } = useCustomer(draft.customer)
  const branch = user?.branch ?? ''
  const product = productOf(draft.product) ?? ACCOUNT_PRODUCTS[0]!
  const sending = intent.phase.at === 'SENDING'

  // A customer file links here with its number. An open outcome keeps its own entries.
  const wanted = query.get('cif')
  useEffect(() => {
    if (wanted && deskOf(user?.userId ?? '').draft.get().customer !== wanted) change({ customer: wanted })
    // Only the address decides. Typing another number afterwards must not be undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])

  const settle = (phase: IntentPhase) => {
    if (phase.at !== 'DONE') return
    clear()
    navigate(`/accounts/${phase.result.result?.accountNo ?? ''}?opened=1`)
  }
  const send = async () => {
    if (intent.locked) return
    const found = !draft.customer.trim() ? t('open.customer.empty') : !customer ? t('open.customer.unknown', { number: draft.customer.trim() }) : customer.status === 'ACTIVE' ? undefined : text(errorText('CUSTOMER_INACTIVE'))
    setProblem(found)
    if (found) {
      document.getElementById(CUSTOMER)?.focus()
      return
    }
    settle(await intent.send('ACCOUNT_OPEN', { cifNo: draft.customer.trim(), productCode: draft.product, branch, currency: draft.currency as 'IDR' }))
  }
  usePageMessage(problem ? { text: problem, tone: 'fail' } : intentMessage(intent.phase, text, { draft: t('open.message'), sending: t('sending') }))
  usePrimaryAction(intent.phase.at === 'UNKNOWN' ? undefined : { label: t('open'), form: FORM, busy: sending || (fetching && !customer) })

  const tiers: readonly Column<Tier>[] = [
    { id: 'from', header: t('open.tier.from', { currency: draft.currency }), align: 'end', slot: 'primary', width: '50%', cell: (row) => formatMoney(row.minBalance, draft.currency) },
    { id: 'rate', header: t('open.tier.rate'), align: 'end', slot: 'amount', cell: (row) => `${formatDecimal(row.rate, 2)}%` },
  ]
  return (
    <Page title={t('open.title')} code="NXACC04" sub={t('open.sub')}>
      <FormSheet
        id={FORM}
        onSubmit={() => void send()}
        outcome={<IntentOutcome intent={intent} onSettled={settle} />}
        effect={
          <>
            <EffectBlock title={t('open.effect')}>
              <Facts
                layout="pairs"
                items={[
                  { label: t('col.customer'), value: customer?.name ?? t('open.waiting') },
                  { label: t('col.number'), value: t('open.number', { start: `${branch}-${product.numberClass}` }) },
                  { label: t('details.balance', { currency: draft.currency }), value: formatMoney('0.00', draft.currency) },
                  { label: t('details.fee', { currency: draft.currency }), value: formatMoney(product.monthlyFee, draft.currency) },
                  { label: t('idle'), value: t('open.idle', { inactive: product.inactiveAfterDays, dormant: formatDecimal(String(product.dormantAfterDays), 0) }) },
                ]}
              />
            </EffectBlock>
            <EffectBlock title={t('open.tiers')} flush>
              <LedgerTable caption={t('open.tiers')} columns={tiers} rows={product.rateTiers} rowKey={(row) => row.minBalance} rowName={(row) => row.minBalance} tabular />
            </EffectBlock>
            <EffectNote>{t('open.note')}</EffectNote>
          </>
        }
      >
        <FormGrid>
          <FieldRow
            id={CUSTOMER}
            label={t('col.customer')}
            error={problem}
            hint={
              customer ? (
                <>
                  {customer.name}, {name('branch', customer.branch)} {customer.status !== 'ACTIVE' && <StatusWord code={customer.status} />}
                </>
              ) : (
                ''
              )
            }
          >
            <CustomerCombobox
              id={CUSTOMER}
              label={t('col.customer')}
              hinted
              invalid={problem !== undefined}
              readOnly={intent.locked}
              value={draft.customer}
              onChange={(next) => {
                change({ customer: next })
                setProblem(undefined)
              }}
            />
          </FieldRow>
          <FieldRow id="open-product" label={t('col.product')}>
            <Select
              id="open-product"
              disabled={intent.locked}
              value={draft.product}
              onChange={(event) => {
                const next = productOf(event.target.value)
                change({ product: event.target.value, currency: next?.currencies.includes(draft.currency) ? draft.currency : (next?.currencies[0] ?? 'IDR') })
              }}
            >
              {ACCOUNT_PRODUCTS.map(({ code }) => (
                <option key={code} value={code}>
                  {name('product', code)}
                </option>
              ))}
            </Select>
          </FieldRow>
          <FieldRow id="open-currency" label={t('col.currency')}>
            <Select id="open-currency" disabled={intent.locked} value={draft.currency} onChange={(event) => change({ currency: event.target.value })}>
              {product.currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </FieldRow>
          <FieldRow id="open-branch" label={t('col.branch')} hint={t('open.branch.hint')}>
            <TextInput id="open-branch" hinted readOnly value={`${name('branch', branch)} ${branch}`} />
          </FieldRow>
        </FormGrid>
      </FormSheet>
    </Page>
  )
}
