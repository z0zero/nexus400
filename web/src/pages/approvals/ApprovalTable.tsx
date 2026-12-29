import type { Approval } from '@/data/contract'
import { useSession } from '@/data/session'
import { useLanguage, useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { useNames } from '@/i18n/useNames'
import { formatDate, formatTime } from '@/lib/format'
import { navigate } from '@/lib/router'
import { Identifier } from '@/ui/Identifier'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Money } from '@/ui/Money'
import { StatusWord } from '@/ui/StatusWord'

/** Requests with their maker and state. Shared by this page and the day sheet. */
export function ApprovalTable({ rows }: { rows: readonly Approval[] }) {
  const t = useT(approvals)
  const name = useNames()
  const language = useLanguage()
  const { users } = useSession()
  const columns: readonly Column<Approval>[] = [
    { id: 'requested', header: t('col.requested'), slot: 'meta', cell: (row) => <span className="nowrap">{`${formatDate(row.businessDate, language)}, ${formatTime(row.requestedAt)}`}</span> },
    { id: 'id', header: t('col.id'), slot: 'metaEnd', cell: (row) => <Identifier value={row.approvalId} to={`/approvals/${row.approvalId}`} /> },
    { id: 'operation', header: t('col.operation'), slot: 'primary', cell: (row) => name('op', row.operation) },
    { id: 'maker', header: t('col.maker'), cell: (row) => users.find((user) => user.userId === row.maker)?.name ?? row.maker },
    {
      id: 'amount',
      header: t('col.amount'),
      align: 'end',
      slot: 'amount',
      cell: (row) =>
        row.amount !== null && row.currency !== null && (
          <>
            <Money value={row.amount} currency={row.currency} /> <span className="help">{row.currency}</span>
          </>
        ),
    },
    { id: 'status', header: t('col.status'), slot: 'status', cell: (row) => <StatusWord code={row.status} /> },
  ]
  return <LedgerTable caption={t('list')} columns={columns} rows={rows} rowKey={(row) => row.approvalId} rowName={(row) => row.approvalId} onOpen={(row) => navigate(`/approvals/${row.approvalId}`)} />
}
