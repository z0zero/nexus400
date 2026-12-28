import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useTaxRule } from '@/data/parameters'
import { useLanguage, useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { digitsOnly, formatAccountNo, formatDate } from '@/lib/format'
import { add, compare, formatDecimal, formatMoneyWithSymbol, isZero } from '@/lib/money'
import { navigate, useLocation } from '@/lib/router'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Choice } from '@/ui/Choice'
import { Facts } from '@/ui/Facts'
import { FieldRow, Select } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { Position } from '@/ui/Position'
import { accountProblem, amountOf } from '@/ui/posting/checks'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useGiven, useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { useAccount } from '@/ui/useAccountOptions'
import { placementDesk } from './desk'
import { checkPlacement, DEPOSIT_PRODUCTS, depositProduct, INSTRUCTIONS, isInstruction, outcomeOf, placementLines, postsOn, termOf, yieldOf, type Instruction, type PlacementDraft } from './rules'

const FORM = 'deposit'
const rp = (value: string) => formatMoneyWithSymbol(value, 'IDR')

/** Placement of a term deposit. The value at maturity stands beside the form, because that is what the customer compares. */
export default function NewDepositPage() {
  const t = useT(deposits)
  const p = useT(posting)
  const name = useNames()
  const language = useLanguage()
  const { user } = useSession()
  const { query } = useLocation()
  const desk = placementDesk(user?.userId ?? '')
  const given = query.get('from')
  const work = useWork({
    desk,
    operation: 'TD_OPEN',
    tidy: (draft) => ({ ...draft, amount: tidyAmount(draft.amount, 'IDR') }),
    payload: (draft) => ({ fromAccountNo: digitsOnly(draft.from), productCode: draft.product, amount: amountOf(draft.amount) ?? '0.00', instruction: isInstruction(draft.instruction) ? draft.instruction : 'PAYOUT' }),
    async check(draft, client) {
      const accountNo = digitsOnly(draft.from)
      return checkPlacement(draft, accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined)
    },
    onPosted: ({ reference, result }) => navigate(`/deposits/${result?.accountNo ?? ''}?reference=${reference ?? ''}`),
  })
  useGiven(desk, 'from', given ? formatAccountNo(given) : undefined)
  const { draft, change, errorOf, readOnly } = work
  const { data: from } = useAccount(draft.from)
  const { data: day } = useRead('system/business-day', {})
  const taxRule = useTaxRule()

  const product = depositProduct(draft.product) ?? DEPOSIT_PRODUCTS[0]!
  const instruction: Instruction = isInstruction(draft.instruction) ? draft.instruction : 'PAYOUT'
  const typed = amountOf(draft.amount)
  const amount = typed && !isZero(typed) ? typed : undefined
  const enough = amount !== undefined && compare(amount, product.minPlacement) >= 0
  const term = day && termOf(day.businessDate, product.termMonths)
  const earned = enough && term && taxRule ? yieldOf(amount, product.rate, term.days, taxRule) : undefined
  const lines = enough && from && !accountProblem(draft.from, from, 'DEBIT') ? placementLines(from, amount) : []
  const policy = usePolicy('TD_OPEN', amount)
  const control = (field: keyof PlacementDraft) => ({ id: `${FORM}-${field}`, invalid: errorOf(field) !== undefined })
  const row = (field: keyof PlacementDraft) => ({ id: `${FORM}-${field}`, error: errorOf(field) })

  const consequence = (option: Instruction): string => {
    if (!amount || !earned || !term) return t(`instruction.${option}.what`)
    const { paid, next } = outcomeOf({ principal: amount, maturityDate: term.maturityDate, productCode: product.code, rate: product.rate, termMonths: product.termMonths }, option, earned)
    return t(`instruction.${option}.with`, { paid: rp(paid), principal: rp(next?.principal ?? '0.00') })
  }
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('new.title')}
      code="NXTDP02"
      sub={t('new.sub')}
      back="/deposits"
      reviewLabel={t('new.review')}
      review={
        !from || !amount || !earned || !term ? undefined : {
          title: t('new.reviewTitle'),
          post: t('new.post'),
          policy,
          facts: [
            { label: t('terms.customer'), value: from.customerName },
            { label: p('from'), value: <Identifier value={from.accountNo} /> },
            { label: t('new.product'), value: `${name('product', product.code)}, ${t('ratePerYear', { rate: formatDecimal(product.rate, 2) })}` },
            { label: t('principal'), value: <strong>{rp(amount)}</strong> },
            { label: t('interest'), value: rp(earned.gross) },
            { label: t('tax'), value: rp(earned.tax) },
            { label: t('maturity'), value: formatDate(term.maturityDate, language) },
            { label: t('new.instruction'), value: `${t(`instruction.${instruction}`)}. ${consequence(instruction)}` },
          ],
          children: <PreviewEntries title={p('entries')} lines={lines} />,
        }
      }
      aside={
        <>
          <EffectBlock title={t('maturityValue')}>
            {amount && earned ? (
              <Position
                stacked
                currency="IDR"
                terms={[
                  { label: t('principal'), value: amount },
                  { label: t('interest'), value: earned.gross, sign: '+' },
                  { label: t('tax'), value: earned.tax, sign: '\u2212' },
                ]}
                total={{ label: t('value'), value: add(amount, earned.net) }}
              />
            ) : (
              <p className="help">{t('new.waiting')}</p>
            )}
            {term && (
              <Facts
                layout="pairs"
                items={[
                  { label: t('start'), value: formatDate(term.startDate, language) },
                  { label: t('maturity'), value: `${formatDate(term.maturityDate, language)}, ${t('days', { days: term.days })}` },
                  { label: t('maturity.posts'), value: postsOn(term.maturityDate) === term.maturityDate ? t('maturity.posts.same') : t('maturity.posts.later', { date: formatDate(postsOn(term.maturityDate), language) }) },
                  { label: t('rate'), value: t('ratePerYear', { rate: formatDecimal(product.rate, 2) }) },
                  taxRule && { label: t('tax.rule'), value: amount && compare(amount, taxRule.exemptUpTo) <= 0 ? t('tax.exempt', { limit: rp(taxRule.exemptUpTo) }) : t('tax.rate', { rate: formatDecimal(taxRule.ratePercent, 0) }) },
                ]}
              />
            )}
          </EffectBlock>
          <PreviewEntries title={p('entries')} lines={lines} waiting={p('entries.waiting')} />
          <PolicyNote policy={policy} />
        </>
      }
    >
      <FieldRow {...row('from')} label={p('from')} hint={<AccountEcho text={draft.from} />}>
        <AccountCombobox {...control('from')} hinted label={p('from')} readOnly={readOnly} value={draft.from} onChange={(value) => change({ from: value })} />
      </FieldRow>
      <FieldRow id={`${FORM}-product`} label={t('new.product')}>
        <Select id={`${FORM}-product`} disabled={readOnly} value={product.code} onChange={(event) => change({ product: event.target.value })}>
          {DEPOSIT_PRODUCTS.map(({ code, rate }) => (
            <option key={code} value={code}>
              {t('new.product.option', { product: name('product', code), rate: formatDecimal(rate, 2) })}
            </option>
          ))}
        </Select>
      </FieldRow>
      <FieldRow {...row('amount')} label={p('amount')} hint={errorOf('amount') ? undefined : draft.amount.trim() ? <AmountEcho text={draft.amount} currency="IDR" /> : t('new.amount.hint', { minimum: rp(product.minPlacement) })}>
        <MoneyInput {...control('amount')} hinted={!errorOf('amount')} readOnly={readOnly} currency="IDR" value={draft.amount} onChange={(value) => change({ amount: value })} />
      </FieldRow>
      <Choice id={`${FORM}-instruction`} label={t('new.instruction')} readOnly={readOnly} value={instruction} onChange={(next) => change({ instruction: next })} options={INSTRUCTIONS.map((option) => ({ value: option, label: t(`instruction.${option}`), detail: consequence(option) }))} />
    </WorkPage>
  )
}
