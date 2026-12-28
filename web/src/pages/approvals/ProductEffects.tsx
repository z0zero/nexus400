import type { ApprovalDetail } from '@/data/contract'
import { useRead } from '@/data/query'
import { useTaxRule } from '@/data/parameters'
import { accounts } from '@/i18n/accounts.id'
import { approvals } from '@/i18n/approvals.id'
import { useLanguage, useT } from '@/i18n/core'
import { deposits } from '@/i18n/deposits.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { closingLines, closingOf } from '@/pages/accounts/rules'
import { breakLines, isInstruction, placementLines } from '@/pages/deposits/rules'
import { Identifier } from '@/ui/Identifier'
import { EffectSection } from '@/ui/posting/EffectSection'
import { textOf } from '@/ui/posting/payload'
import { useAccount } from '@/ui/useAccountOptions'

interface EffectProps {
  approval: ApprovalDetail
}

function PlacementEffect({ approval: { payload } }: EffectProps) {
  const t = useT(deposits)
  const p = useT(posting)
  const name = useNames()
  const { data: from } = useAccount(textOf(payload, 'fromAccountNo'))
  const [amount, instruction] = [textOf(payload, 'amount'), textOf(payload, 'instruction')]
  return (
    <EffectSection
      facts={[
        { label: p('from'), value: `${from?.customerName ?? ''} ${formatAccountNo(textOf(payload, 'fromAccountNo'))}`.trim() },
        { label: t('new.product'), value: name('product', textOf(payload, 'productCode')) },
        { label: t('principal'), value: formatMoneyWithSymbol(amount, 'IDR') },
        isInstruction(instruction) && { label: t('new.instruction'), value: t(`instruction.${instruction}`) },
      ]}
      lines={from ? placementLines(from, amount) : []}
    />
  )
}

/** Balances and interest move while a request waits, so the entries are worked out from the account as it is now. */
function BreakEffect({ approval: { payload, status } }: EffectProps) {
  const t = useT(approvals)
  const words = useT(deposits)
  const language = useLanguage()
  const accountNo = textOf(payload, 'accountNo')
  const { data: deposit } = useRead('term-deposits/{accountNo}', { accountNo })
  const { data: linked } = useAccount(deposit?.linkedAccountNo ?? '')
  const waits = status === 'PENDING' && deposit?.status === 'ACTIVE'
  return (
    <EffectSection
      note={waits && t('effect.now')}
      facts={[
        { label: t('field.accountNo'), value: <Identifier value={accountNo} to={`/deposits/${accountNo}`} /> },
        deposit && { label: words('terms.customer'), value: deposit.customerName },
        deposit && { label: words('maturity'), value: formatDate(deposit.maturityDate, language) },
        linked && { label: words('terms.linked'), value: <Identifier value={linked.accountNo} to={`/accounts/${linked.accountNo}`} /> },
      ]}
      lines={waits && linked ? breakLines({ deposit, linked }, deposit.accruedPosted) : []}
    />
  )
}

function ClosingEffect({ approval: { payload, status } }: EffectProps) {
  const t = useT(approvals)
  const words = useT(accounts)
  const [accountNo, payoutNo] = [textOf(payload, 'accountNo'), textOf(payload, 'payoutAccountNo')]
  const { data: account } = useAccount(accountNo)
  const { data: payout } = useAccount(payoutNo)
  const tax = useTaxRule()
  const waits = status === 'PENDING' && account !== undefined && account.status !== 'CLOSED' && tax !== undefined
  const closing = waits ? closingOf(account, tax) : undefined
  return (
    <EffectSection
      note={waits && t('effect.now')}
      facts={[
        { label: t('field.accountNo'), value: <Identifier value={accountNo} to={`/accounts/${accountNo}`} /> },
        account && { label: words('col.customer'), value: account.customerName },
        payoutNo !== '' && { label: words('close.to'), value: `${payout?.customerName ?? ''} ${formatAccountNo(payoutNo)}`.trim() },
        account && closing && { label: words('close.payout'), value: <strong>{formatMoneyWithSymbol(closing.payout, account.currency)}</strong> },
      ]}
      lines={waits && closing ? closingLines(account, payout, closing) : []}
    />
  )
}

const EFFECTS = { TD_OPEN: PlacementEffect, TD_BREAK: BreakEffect, ACCOUNT_CLOSE: ClosingEffect }

/** An account or deposit request while it waits. The entries follow the rules of the page that sent it. */
export function ProductEffect({ approval }: EffectProps) {
  const Known = EFFECTS[approval.operation as keyof typeof EFFECTS]
  return <Known approval={approval} />
}
