import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useLanguage, useT } from '@/i18n/core'
import { loans } from '@/i18n/loans.id'
import { formatDate } from '@/lib/format'
import { formatDecimal, formatMoneyWithSymbol } from '@/lib/money'
import { Identifier } from '@/ui/Identifier'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'
import { disbursementLines, dueInstalments, payoffLines, planOf, repaymentLines, TERMS } from './rules'

const rp = (value: string) => formatMoneyWithSymbol(value, 'IDR')

const REQUESTS: readonly string[] = ['LOAN_ORIGINATE', 'LOAN_REPAY', 'LOAN_PAYOFF']
export const isLoanRequest = (operation: string): boolean => REQUESTS.includes(operation)

/** The loan a manager is asked to approve: its cost for the customer and the entries of the disbursement. */
function OriginationEffect({ approval: { payload } }: { approval: ApprovalDetail }) {
  const t = useT(loans)
  const language = useLanguage()
  const { data: settlement } = useAccount(textOf(payload, 'settlementAccountNo'))
  const { data: day } = useRead('system/business-day', {})
  const principal = textOf(payload, 'principal')
  const termMonths = Number(payload.termMonths)
  if (!settlement || !day || !principal || !termMonths) return null
  const plan = planOf({ principal, rate: TERMS.rate, termMonths, startDate: day.businessDate })
  return (
    <EffectSection
      facts={[
        { label: t('apply.customer'), value: settlement.customerName },
        { label: t('apply.settlement'), value: <Identifier value={settlement.accountNo} /> },
        { label: t('apply.principal'), value: <strong>{rp(principal)}</strong> },
        { label: t('terms.term'), value: t('terms.term.value', { count: termMonths }) },
        { label: t('apply.payment'), value: rp(plan.payment) },
        { label: t('apply.first'), value: formatDate(plan.instalments[0]!.dueDate, language) },
        { label: t('apply.interest'), value: rp(plan.totalInterest) },
        { label: t('apply.fee', { rate: formatDecimal(TERMS.provisionFeeRate, 0) }), value: rp(plan.fee) },
      ]}
      lines={disbursementLines(settlement, principal, plan.fee)}
    />
  )
}

/** A repayment or payoff above the authority of its maker. The loan can move while it waits, so this is the amount of today. */
function CollectionEffect({ approval: { operation, payload } }: { approval: ApprovalDetail }) {
  const t = useT(loans)
  const language = useLanguage()
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  const { data: loan } = useRead('loans/{accountNo}', { accountNo: textOf(payload, 'loanAccountNo') })
  const quote = loan?.payoffQuote
  if (!from || !loan || !quote) return null
  const oldest = dueInstalments(loan, quote.businessDate)[0]
  const whole = operation === 'LOAN_PAYOFF'
  const total = whole ? quote.total : oldest?.total
  return (
    <EffectSection
      facts={[
        { label: t('source'), value: <>{from.customerName} <Identifier value={from.accountNo} /></> },
        { label: t('effect.loan'), value: <>{loan.customerName} <Identifier value={loan.accountNo} to={`/loans/${loan.accountNo}`} /></> },
        !whole && oldest && { label: t('due.col.number'), value: oldest.number },
        !whole && oldest && { label: t('due.col.date'), value: formatDate(oldest.dueDate, language) },
        total !== undefined && { label: t('effect.total'), value: <strong>{rp(total)}</strong> },
      ]}
      lines={whole ? payoffLines(from, loan, quote) : oldest ? repaymentLines(from, loan, oldest) : []}
    />
  )
}

export const LoanEffect = ({ approval }: { approval: ApprovalDetail }) => (approval.operation === 'LOAN_ORIGINATE' ? <OriginationEffect approval={approval} /> : <CollectionEffect approval={approval} />)
