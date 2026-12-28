import { useState } from 'react'
import { useBank } from '@/data/context'
import { showResult, useDesk } from '@/data/desk'
import { completeLines } from '@/data/posting'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT, useText } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { loans } from '@/i18n/loans.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { digitsOnly, formatDate } from '@/lib/format'
import { openPrompt, useKeys } from '@/lib/keys'
import { formatDecimal, formatMoney, formatMoneyWithSymbol, subtract } from '@/lib/money'
import { goBack } from '@/lib/router'
import { JournalEntries } from '@/pages/journal/lines'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { Button } from '@/ui/Button'
import { StackedBar } from '@/ui/charts/StackedBar'
import { seriesColour } from '@/ui/charts/series'
import { Entries } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { FieldRow, TextInput } from '@/ui/Field'
import { EffectFacts, EffectNote, FormSheet } from '@/ui/FormSheet'
import { Identifier } from '@/ui/Identifier'
import { IntentOutcome } from '@/ui/IntentOutcome'
import { AmountEcho, MoneyInput, tidyAmount } from '@/ui/MoneyInput'
import { Page, Section } from '@/ui/Sheet'
import { ReviewDialog } from '@/ui/ReviewDialog'
import { useAccount } from '@/ui/useAccountOptions'
import { useIntentMessage } from '@/ui/useIntentMessage'
import { applicationDesk } from './desk'
import { checkApplication, disbursementLines, planOf, principalOf, TERMS, termOf, type ApplicationField, type Problem } from './rules'
import { ScheduleTable } from './ScheduleTable'
import styles from './Loans.module.css'

const FORM = 'loan-application'
const idOf = (field: ApplicationField) => `loan-${field}`
const idr = (value: string) => formatMoney(value, 'IDR')
const percent = (rate: string) => formatDecimal(rate, 0)

/** Request of a new loan. The customer sees the whole schedule before anything is asked of the bank. */
export default function ApplicationPage() {
  const t = useT(loans)
  const word = useT(common)
  const text = useText()
  const name = useNames()
  const language = useLanguage()
  const { client } = useBank()
  const { user } = useSession()
  const { draft, change, clear, intent, readOnly } = useDesk(applicationDesk)
  const { data: day } = useRead('system/business-day', {})
  const { data: settlement } = useAccount(draft.settlement)
  const [found, setFound] = useState<readonly Problem<ApplicationField>[]>([])
  const [attempt, setAttempt] = useState(0)

  const principal = principalOf(draft.principal)
  const termMonths = termOf(draft.term)
  const plan = principal && termMonths && day ? planOf({ principal, rate: TERMS.rate, termMonths, startDate: day.businessDate }) : undefined
  const lines = plan && principal && settlement?.currency === 'IDR' ? completeLines(disbursementLines(settlement, principal, plan.fee)) : []

  const problems = found.map((problem) => ({ field: idOf(problem.field), text: text(problem.text) }))
  const errorOf = (field: ApplicationField) => problems.find((problem) => problem.field === idOf(field))?.text
  const edit = (next: Partial<typeof draft>) => {
    change(next)
    setFound((current) => current.filter(({ field }) => !(field in next)))
  }
  const review = async () => {
    if (readOnly) return
    change({ principal: tidyAmount(draft.principal, 'IDR') }) // Enter submits without leaving the field
    const accountNo = digitsOnly(draft.settlement)
    const account = accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }).catch(() => settlement) : undefined
    const problemsNow = checkApplication(draft, account, user?.branch)
    setFound(problemsNow)
    setAttempt((count) => count + 1)
    if (problemsNow.length === 0) intent.setPhase({ at: 'REVIEW' })
  }
  const send = async () => {
    if (!settlement || !principal || !termMonths) return
    showResult(await intent.send('LOAN_ORIGINATE', { cifNo: settlement.cifNo, productCode: TERMS.productCode, principal, termMonths, settlementAccountNo: settlement.accountNo }))
  }

  useKeys([
    { key: 'F4', label: word('key.prompt'), run: () => openPrompt() || document.getElementById(idOf('settlement'))?.focus() },
    { key: 'F12', label: word('key.cancel'), run: () => goBack('/loans') },
  ])
  usePageMessage(useIntentMessage(intent.phase, { text: t('apply.message') }, problems))
  usePrimaryAction(intent.locked ? undefined : { label: t('apply.review'), form: FORM })

  const first = plan?.instalments[0]
  const last = plan?.instalments.at(-1)
  return (
    <Page title={t('apply.title')} code="NXLON02" sub={t('apply.sub')} tools={!intent.locked && (draft.settlement || draft.principal) ? <Button onClick={clear}>{word('form.clear')}</Button> : undefined}>
      <IntentOutcome intent={intent} onSettled={showResult} refused={word('send.refused')} />
      <FormSheet
        id={FORM}
        onSubmit={() => void review()}
        problems={problems}
        attempt={attempt}
        fields={
          <>
            <FieldRow id={idOf('settlement')} label={t('apply.settlement')} error={errorOf('settlement')} hint={settlement ? <AccountEcho text={draft.settlement} /> : t('apply.settlement.hint')}>
              <AccountCombobox id={idOf('settlement')} hinted invalid={Boolean(errorOf('settlement'))} readOnly={readOnly} label={t('apply.settlement')} value={draft.settlement} onChange={(settlement) => edit({ settlement })} />
            </FieldRow>
            <FieldRow
              id={idOf('principal')}
              label={t('apply.principal')}
              error={errorOf('principal')}
              hint={errorOf('principal') ? undefined : principal ? <AmountEcho text={draft.principal} currency="IDR" /> : t('apply.principal.hint', { min: formatMoneyWithSymbol(TERMS.minPrincipal, 'IDR'), max: formatMoneyWithSymbol(TERMS.maxPrincipal, 'IDR') })}
            >
              <MoneyInput id={idOf('principal')} hinted={!errorOf('principal')} invalid={Boolean(errorOf('principal'))} readOnly={readOnly} currency="IDR" value={draft.principal} onChange={(principal) => edit({ principal })} />
            </FieldRow>
            <FieldRow id={idOf('term')} label={t('apply.term')} error={errorOf('term')} hint={errorOf('term') ? undefined : t('apply.term.hint', { min: TERMS.minTermMonths, max: TERMS.maxTermMonths })}>
              <TextInput id={idOf('term')} hinted={!errorOf('term')} invalid={Boolean(errorOf('term'))} readOnly={readOnly} numeric inputMode="numeric" maxLength={2} value={draft.term} onChange={(event) => edit({ term: event.target.value })} />
            </FieldRow>
            <Facts
              items={[
                { label: t('terms.rate'), value: t('terms.rate.value', { rate: percent(TERMS.rate) }) },
                { label: t('terms.penalty'), value: t('terms.penalty.value', { rate: percent(TERMS.penaltyRate) }) },
              ]}
            />
          </>
        }
        effect={
          <>
            {plan && first && last && principal && (
              <EffectFacts>
                <Facts
                  items={[
                    { label: t('apply.payment'), value: <strong className={styles.lead}>{idr(plan.payment)}</strong> },
                    { label: t('apply.first'), value: formatDate(first.dueDate, language) },
                    { label: t('apply.last'), value: formatDate(last.dueDate, language) },
                    { label: t('apply.interest'), value: idr(plan.totalInterest) },
                    { label: t('apply.fee', { rate: percent(TERMS.provisionFeeRate) }), value: idr(plan.fee) },
                    { label: t('apply.net'), value: idr(subtract(principal, plan.fee)) },
                  ]}
                />
              </EffectFacts>
            )}
            {lines.length > 0 ? <JournalEntries title={t('apply.entries')} lines={lines} /> : <Entries title={t('apply.entries')} currency="IDR" lines={[]} waiting={t('apply.waiting')} />}
            <EffectNote>{word('send.approval')}</EffectNote>
          </>
        }
      >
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
      </FormSheet>
      {settlement && principal && termMonths && plan && first && (
        <ReviewDialog
          title={t('apply.reviewTitle')}
          phase={intent.phase.at}
          submit={t('request.send')}
          note={word('send.approval')}
          onSubmit={() => void send()}
          onChange={() => intent.setPhase({ at: 'DRAFT' })}
          facts={[
            { label: t('apply.customer'), value: settlement.customerName },
            { label: t('apply.settlement'), value: <Identifier value={settlement.accountNo} /> },
            { label: t('terms.product'), value: name('product', TERMS.productCode) },
            { label: t('apply.principal'), value: <strong>{idr(principal)}</strong> },
            { label: t('terms.term'), value: t('terms.term.value', { count: termMonths }) },
            { label: t('apply.payment'), value: idr(plan.payment) },
            { label: t('apply.first'), value: formatDate(first.dueDate, language) },
            { label: t('apply.interest'), value: idr(plan.totalInterest) },
            { label: t('apply.fee', { rate: percent(TERMS.provisionFeeRate) }), value: idr(plan.fee) },
          ]}
        >
          <JournalEntries title={t('apply.entries')} lines={lines} />
        </ReviewDialog>
      )}
    </Page>
  )
}
