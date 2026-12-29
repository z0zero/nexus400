import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { digitsOnly, formatDate } from '@/lib/format'
import { formatDecimal, formatMoneyWithSymbol, subtract } from '@/lib/money'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { StackedBar } from '@/ui/charts/StackedBar'
import { seriesColour } from '@/ui/charts/series'
import { Facts } from '@/ui/Facts'
import { FieldRow, TextInput } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { EffectBlock, PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { usePolicy } from '@/ui/posting/usePolicy'
import { openJournal, useWork } from '@/ui/posting/useWork'
import { WorkPage } from '@/ui/posting/WorkPage'
import { Section, Sheet } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'
import { applicationDesk } from './desk'
import styles from './Loans.module.css'
import { checkApplication, disbursementLines, planOf, principalOf, TERMS, termOf, type ApplicationField } from './rules'
import { ScheduleTable } from './ScheduleTable'

const FORM = 'loan-application'
const rp = (value: string) => formatMoneyWithSymbol(value, 'IDR')
const percent = (rate: string) => formatDecimal(rate, 0)

/** Request of a new loan. The customer sees the whole schedule before anything is asked of the bank. */
export default function ApplicationPage() {
  const t = useT(loans)
  const p = useT(posting)
  const name = useNames()
  const language = useLanguage()
  const { user } = useSession()
  const { data: day } = useRead('system/business-day', {})
  const work = useWork({
    desk: applicationDesk(user?.userId ?? ''),
    operation: 'LOAN_ORIGINATE',
    tidy: (draft) => ({ ...draft, principal: tidyAmount(draft.principal, 'IDR') }),
    payload: (draft) => ({ cifNo: settlement?.cifNo ?? '', productCode: TERMS.productCode, principal: principalOf(draft.principal) ?? '0.00', termMonths: termOf(draft.term) ?? 0, settlementAccountNo: digitsOnly(draft.settlement) }),
    async check(draft, client) {
      const accountNo = digitsOnly(draft.settlement)
      return checkApplication(draft, accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined, user?.branch)
    },
    onPosted: openJournal,
  })
  const { draft, change, errorOf, readOnly } = work
  const { data: settlement } = useAccount(draft.settlement)
  const principal = principalOf(draft.principal)
  const termMonths = termOf(draft.term)
  const plan = principal && termMonths && day ? planOf({ principal, rate: TERMS.rate, termMonths, startDate: day.businessDate }) : undefined
  const first = plan?.instalments[0]
  const last = plan?.instalments.at(-1)
  const lines = plan && principal && settlement?.currency === 'IDR' ? disbursementLines(settlement, principal, plan.fee) : []
  const policy = usePolicy('LOAN_ORIGINATE', principal)
  const control = (field: ApplicationField) => ({ id: `${FORM}-${field}`, invalid: errorOf(field) !== undefined, readOnly })
  const row = (field: ApplicationField) => ({ id: `${FORM}-${field}`, error: errorOf(field) })
  const cost = plan && [
    { label: t('apply.interest'), value: rp(plan.totalInterest) },
    { label: t('apply.fee', { rate: percent(TERMS.provisionFeeRate) }), value: rp(plan.fee) },
  ]
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('apply.title')}
      code="NXLON02"
      sub={t('apply.sub')}
      back="/loans"
      resting={t('apply.message')}
      reviewLabel={t('apply.review')}
      review={
        !settlement || !principal || !plan || !first || !cost ? undefined : {
          title: t('apply.reviewTitle'),
          post: p('submit'),
          policy,
          facts: [
            { label: t('apply.customer'), value: settlement.customerName },
            { label: t('apply.settlement'), value: <Identifier value={settlement.accountNo} /> },
            { label: t('terms.product'), value: name('product', TERMS.productCode) },
            { label: t('apply.principal'), value: <strong>{rp(principal)}</strong> },
            { label: t('terms.term'), value: t('terms.term.value', { count: plan.instalments.length }) },
            { label: t('apply.payment'), value: rp(plan.payment) },
            { label: t('apply.first'), value: formatDate(first.dueDate, language) },
            ...cost,
          ],
          children: <PreviewEntries title={p('entries')} lines={lines} />,
        }
      }
      aside={
        <>
          {plan && first && last && principal && (
            <EffectBlock title={t('apply.result')}>
              <Facts
                layout="pairs"
                items={[
                  { label: t('apply.payment'), value: <strong className={styles.lead}>{rp(plan.payment)}</strong> },
                  { label: t('apply.first'), value: formatDate(first.dueDate, language) },
                  { label: t('apply.last'), value: formatDate(last.dueDate, language) },
                  ...(cost ?? []),
                  { label: t('apply.net'), value: rp(subtract(principal, plan.fee)) },
                ]}
              />
            </EffectBlock>
          )}
          <PreviewEntries title={p('entries')} lines={lines} waiting={t('apply.waiting')} />
          <PolicyNote policy={policy} />
        </>
      }
      after={
        <Sheet>
          <Section title={t('apply.schedule')} note={plan && t('terms.term.value', { count: plan.instalments.length })} flush={plan !== undefined}>
            {plan && principal && day ? (
              <>
                <div className={styles.bar}>
                  <StackedBar
                    label={t('apply.cost')}
                    currency="IDR"
                    parts={[
                      { id: 'principal', label: t('apply.cost.principal'), value: principal, colour: seriesColour(1) },
                      { id: 'interest', label: t('apply.cost.interest'), value: plan.totalInterest, colour: seriesColour(2) },
                      { id: 'fee', label: t('apply.cost.fee'), value: plan.fee, colour: seriesColour(4) },
                    ]}
                  />
                </div>
                <ScheduleTable rows={plan.instalments} />
                <div className={styles.explain}>
                  <p className="help">{t('apply.schedule.last')} {t('apply.startToday', { date: formatDate(day.businessDate, language) })}</p>
                </div>
              </>
            ) : (
              <p>{t('apply.schedule.waiting')}</p>
            )}
          </Section>
        </Sheet>
      }
    >
      <FieldRow {...row('settlement')} label={t('apply.settlement')} hint={settlement ? <AccountEcho text={draft.settlement} /> : t('apply.settlement.hint')}>
        <AccountCombobox {...control('settlement')} hinted label={t('apply.settlement')} value={draft.settlement} onChange={(next) => change({ settlement: next })} />
      </FieldRow>
      <FieldRow {...row('principal')} label={`${t('apply.principal')}, IDR`} hint={errorOf('principal') ? undefined : principal ? <AmountEcho text={draft.principal} currency="IDR" /> : t('apply.principal.hint', { min: rp(TERMS.minPrincipal), max: rp(TERMS.maxPrincipal) })}>
        <MoneyInput {...control('principal')} hinted={!errorOf('principal')} currency="IDR" value={draft.principal} onChange={(next) => change({ principal: next })} />
      </FieldRow>
      <FieldRow {...row('term')} label={t('apply.term')} hint={errorOf('term') ? undefined : t('apply.term.hint', { min: TERMS.minTermMonths, max: TERMS.maxTermMonths })}>
        <TextInput {...control('term')} hinted={!errorOf('term')} numeric inputMode="numeric" maxLength={2} value={draft.term} onChange={(event) => change({ term: event.target.value })} />
      </FieldRow>
      <Facts
        layout="pairs"
        items={[
          { label: t('terms.rate'), value: t('terms.rate.value', { rate: percent(TERMS.rate) }) },
          { label: t('terms.penalty'), value: t('terms.penalty.value', { rate: percent(TERMS.penaltyRate) }) },
        ]}
      />
    </WorkPage>
  )
}
