import { useState } from 'react'
import type { PageProps } from '@/app/area'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useT } from '@/i18n/core'
import { journal } from '@/i18n/journal.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { LinkButton } from '@/ui/Button'
import { Page, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { ReversalDialog } from './ReversalDialog'
import { TransactionView } from './TransactionView'

export default function TransactionPage({ params }: PageProps) {
  const reference = (params.reference ?? '').toUpperCase()
  const t = useT(journal)
  const name = useNames()
  const { can } = useSession()
  const query = useRead('journals/{reference}', { reference })
  const [reversing, setReversing] = useState(false)
  const transaction = query.data
  const mayReverse = Boolean(transaction?.reversible) && can('reversal:request')

  usePageMessage(
    transaction && {
      text: transaction.reversedBy ? t('message.reversed', { reference: transaction.reversedBy }) : transaction.reversalOf ? t('message.reversal', { reference: transaction.reversalOf }) : t('message.posted', { reference }),
      tone: transaction.reversedBy ? 'info' : 'ok',
    },
  )
  usePrimaryAction(mayReverse ? { label: t('reverse'), run: () => setReversing(true) } : undefined)

  return (
    <Page
      title={t('transaction', { reference })}
      code="NXJRN02"
      sub={transaction && t('transaction.sub', { type: name('txn', transaction.txnCode), branch: name('branch', transaction.originBranch) })}
      tools={transaction?.txnCode === 'TRF' && <LinkButton to={`/receipt/${reference}`}>{t('receipt')}</LinkButton>}
    >
      <Ready
        query={query}
        permission="journal:read"
        missing={
          <Sheet>
            <EmptyState title={t('transaction.missing', { reference })} action={<LinkButton to="/journal">{t('title')}</LinkButton>}>
              {t('transaction.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {(data) => <TransactionView transaction={data} />}
      </Ready>
      {reversing && transaction && <ReversalDialog transaction={transaction} onClose={() => setReversing(false)} />}
    </Page>
  )
}
