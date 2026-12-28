import type { Account } from '@/data/contract'
import { accounts } from '@/i18n/accounts.id'
import { useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatMoney, isZero } from '@/lib/money'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { obstacleOf, type AccountObstacle } from '@/ui/posting/checks'
import { StatusWord } from '@/ui/StatusWord'
import { productOf } from './rules'

interface Rule {
  id: string
  movement: string
  now: 'ALLOWED' | 'BLOCKED' | 'RUNS' | 'PAUSED'
  because: string
}

const LOOK = { ALLOWED: 'ACTIVE', BLOCKED: 'REJECTED', RUNS: 'ACTIVE', PAUSED: 'ACTIVE' } as const

/** What the status and the restriction mean for each kind of posting, with the reason next to it. */
export function Allowed({ account }: { account: Pick<Account, 'status' | 'restriction' | 'productCode' | 'currency'> }) {
  const t = useT(accounts)
  const name = useNames()
  const reason = (obstacle: AccountObstacle | undefined, free: string) => (obstacle === undefined ? free : obstacle === 'RESTRICTED' ? t('allowed.RESTRICTED', { restriction: name('restriction', account.restriction) }) : t(`allowed.${obstacle}`))
  const debit = obstacleOf(account, 'DEBIT')
  const credit = obstacleOf(account, 'CREDIT')
  const fee = productOf(account.productCode)?.monthlyFee ?? '0.00'
  const closed = account.status === 'CLOSED'
  const rules: Rule[] = [
    { id: 'debit', movement: t('allowed.debits'), now: debit ? 'BLOCKED' : 'ALLOWED', because: reason(debit, t('allowed.free')) },
    { id: 'credit', movement: t('allowed.credits'), now: credit ? 'BLOCKED' : 'ALLOWED', because: reason(credit, t(account.status === 'INACTIVE' ? 'allowed.inactiveCredit' : 'allowed.free')) },
    {
      id: 'bank',
      movement: t('allowed.bank'),
      now: closed ? 'BLOCKED' : account.status !== 'ACTIVE' && !isZero(fee) ? 'PAUSED' : 'RUNS',
      because: closed ? t('allowed.CLOSED') : isZero(fee) ? t('allowed.interestOnly') : t(account.status === 'ACTIVE' ? 'allowed.fee' : 'allowed.feePaused', { fee: `${formatMoney(fee, account.currency)} ${account.currency}` }),
    },
  ]
  const columns: readonly Column<Rule>[] = [
    { id: 'movement', header: t('allowed.movement'), slot: 'primary', width: '38%', cell: (row) => row.movement },
    { id: 'now', header: t('allowed.now'), slot: 'amount', width: '18%', cell: (row) => <StatusWord code={LOOK[row.now]} word={t(`allowed.word.${row.now}`)} /> },
    { id: 'because', header: t('allowed.because'), slot: 'meta', cell: (row) => row.because },
  ]
  return <LedgerTable caption={t('allowed')} columns={columns} rows={rules} rowKey={(row) => row.id} rowName={(row) => row.movement} tabular={false} />
}
