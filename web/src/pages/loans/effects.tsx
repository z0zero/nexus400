import type { ApprovalDetail } from '@/data/contract'
import { completeLines } from '@/data/posting'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { formatDate } from '@/lib/format'
import { formatDecimal, formatMoney } from '@/lib/money'
import { JournalEntries } from '@/pages/journal/lines'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Section } from '@/ui/Sheet'
import { useAccount } from '@/ui/useAccountOptions'
import { disbursementLines, dueInstalments, payoffLines, planOf, repaymentLines, TERMS } from './rules'

type Payload = ApprovalDetail['payload']
const textOf = (payload: Payload, field: string): string => (typeof payload[field] === 'string' ? payload[field] : '')
const idr = (value: string) => formatMoney(value, 'IDR')

/** The loan a manager is asked to approve: its cost for the customer and the entries of the disbursement. */
export function OriginationEffect({ payload }: { payload: Payload }) {
  const t = useT(loans)
  const language = useLanguage()
  const { data: settlement } = useAccount(textOf(payload, 'settlementAccountNo'))
  const { data: day } = useRead('system/business-day', {})
  const principal = textOf(payload, 'principal')
  const termMonths = Number(payload.termMonths)
  if (!settlement || !day || !principal || !termMonths) return null
  const plan = planOf({ principal, rate: TERMS.rate, termMonths, startDate: day.businessDate })
  return (
    <>
      <Section title={t('apply.title')}>
        <Facts
          items={[
            { label: t('apply.customer'), value: settlement.customerName },
            { label: t('apply.settlement'), value: <Identifier value={settlement.accountNo} /> },
            { label: t('apply.principal'), value: <strong>{idr(principal)}</strong> },
            { label: t('terms.term'), value: t('terms.term.value', { count: termMonths }) },
            { label: t('apply.payment'), value: idr(plan.payment) },
            { label: t('apply.first'), value: formatDate(plan.instalments[0]!.dueDate, language) },
            { label: t('apply.interest'), value: idr(plan.totalInterest) },
            { label: t('apply.fee', { rate: formatDecimal(TERMS.provisionFeeRate, 0) }), value: idr(plan.fee) },
          ]}
        />
      </Section>
      <Section title={t('apply.entries')} flush>
        <JournalEntries title={t('apply.entries')} lines={completeLines(disbursementLines(settlement, principal, plan.fee))} />
      </Section>
    </>
  )
}

/** A repayment or payoff above the authority of its maker. */
export function CollectionEffect({ operation, payload }: { operation: 'LOAN_REPAY' | 'LOAN_PAYOFF'; payload: Payload }) {
  const t = useT(loans)
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  const { data: loan } = useRead('loans/{accountNo}', { accountNo: textOf(payload, 'loanAccountNo') })
  const quote = loan?.payoffQuote
  if (!from || !loan || !quote) return null
  const oldest = dueInstalments(loan, quote.businessDate)[0]
  const lines = operation === 'LOAN_PAYOFF' ? payoffLines(from, loan, quote) : oldest ? repaymentLines(from, loan, oldest) : []
  return (
    <Section title={t('entries')} note={<Identifier value={loan.accountNo} to={`/loans/${loan.accountNo}`} />} flush>
      <JournalEntries title={t('entries')} lines={completeLines(lines)} />
    </Section>
  )
}
