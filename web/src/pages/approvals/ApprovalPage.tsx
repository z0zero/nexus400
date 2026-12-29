import type { PageProps } from '@/app/area'
import { approversFor, authorityOf, postsJournal } from '@/data/catalog'
import type { ApprovalDetail } from '@/data/contract'
import type { IntentPhase } from '@/data/intent'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useRecordIntent, type IntentControls } from '@/data/useIntent'
import { useLanguage, useT } from '@/i18n/core'
import { approvals } from '@/i18n/approvals.id'
import { posting } from '@/i18n/posting.id'
import { useNames } from '@/i18n/useNames'
import { useRoleList } from '@/i18n/useRoleList'
import { focusTitle } from '@/lib/arrival'
import { usePageMessage, type Message } from '@/lib/dock'
import { formatDateTime } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { JournalEntries } from '@/pages/journal/lines'
import { useOrder } from '@/pages/payments/useListed'
import { ApprovalPanel } from '@/ui/ApprovalPanel'
import { LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Money } from '@/ui/Money'
import { textOf } from '@/ui/posting/payload'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, LoadingState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { decidersOf, obstacleFor } from './deciders'
import { Effect } from './Effect'

function Decision({ approval, intent, unread }: { approval: ApprovalDetail; intent: IntentControls; unread: boolean }) {
  const t = useT(approvals)
  const name = useNames()
  const { user, users } = useSession()
  const { query, order } = useOrder(textOf(approval.payload, 'orderId'), approval.operation === 'ORDER_RESOLVE')
  const obstacle = user && obstacleFor(user, approval, order?.maker)
  const able = approversFor(approval.operation, approval.amount, approval.currency ?? 'IDR').filter((role) => (approval.approverRoles as readonly string[]).includes(role))
  const roles = useRoleList()(able.length > 0 ? able : approval.approverRoles)
  const texts = {
    SELF: `${t('self')} ${t('approvers', { roles })}`,
    TILL: `${t('ownTill')} ${t('approvers', { roles })}`,
    ORDER: `${t('ownOrder')} ${t('approvers', { roles })}`,
    ROLE: `${t('notApprover', { role: name('role', user?.role ?? '') })} ${t('approvers', { roles })}`,
    BRANCH: t('approvers', { roles: `${roles} (${name('branch', approval.originBranch)})` }),
    AUTHORITY: t('authority', { limit: formatMoneyWithSymbol(authorityOf(user?.role ?? '', approval.currency ?? 'IDR'), approval.currency ?? 'IDR') }),
  }
  return (
    <Section title={t('decide')} note={t('decide.note')}>
      {query.fetching && !order ? (
        <LoadingState />
      ) : (
        <ApprovalPanel
          approvalId={approval.approvalId}
          intent={intent}
          obstacle={obstacle && texts[obstacle]}
          note={approval.operation === 'ORDER_RESOLVE' && !order ? t('orderUnread') : undefined}
          deciders={decidersOf(users, approval, order?.maker)}
          posts={postsJournal(approval)}
          unread={unread}
          onDecided={() => focusTitle()}
        />
      )}
    </Section>
  )
}

function PostedEntries({ reference }: { reference: string }) {
  const t = useT(approvals)
  const { data } = useRead('journals/{reference}', { reference })
  return (
    <Section title={t('effect.done')} note={<Identifier value={reference} to={`/journal/${reference}`} />} flush>
      {data && <JournalEntries title={t('effect.done')} lines={data.lines} />}
    </Section>
  )
}

function useMessage(approval: ApprovalDetail | undefined, phase: IntentPhase, unread: boolean, person: (userId: string | null) => string): Message | undefined {
  const t = useT(approvals)
  const p = useT(posting)
  const { user } = useSession()
  const posts = approval !== undefined && postsJournal(approval)
  const checker = approval && approval.checker !== user?.userId ? person(approval.checker) : ''
  if (approval && phase.at === 'UNKNOWN') return { text: p(phase.checked ? 'message.unknownChecked' : 'message.unknown'), tone: 'unknown' }
  switch (approval?.status) {
    case 'PENDING':
      if (phase.at === 'SENDING') return { text: p('message.sending'), tone: 'wait' }
      if (phase.at === 'DONE') return { text: p(unread ? 'message.unread' : 'message.answered'), tone: 'wait' }
      return { text: t(posts ? 'message.pending' : 'message.pending.change'), tone: 'wait' }
    case 'APPROVED':
      if (checker) return { text: approval.reference ? t('message.approved.by', { name: checker, reference: approval.reference }) : t('message.approved.change.by', { name: checker }), tone: 'ok' }
      return { text: approval.reference ? t('message.approved', { reference: approval.reference }) : t('message.approved.change'), tone: 'ok' }
    case 'REJECTED':
      if (checker) return { text: t(posts ? 'message.rejected.by' : 'message.rejected.change.by', { name: checker }), tone: 'fail' }
      return { text: t(posts ? 'message.rejected' : 'message.rejected.change'), tone: 'fail' }
    case 'EXPIRED':
      return { text: t(posts ? 'message.expired' : 'message.expired.change') }
    default:
      return undefined
  }
}

export default function ApprovalPage({ params }: PageProps) {
  const id = params.approvalId ?? ''
  const t = useT(approvals)
  const name = useNames()
  const language = useLanguage()
  const { users, can } = useSession()
  const query = useRead('approvals/{approvalId}', { approvalId: id })
  const approval = query.data
  const person = (userId: string | null) => users.find((user) => user.userId === userId)?.name ?? userId ?? ''
  const intent = useRecordIntent('APPROVE', id)
  const unread = query.failure !== undefined && !query.fetching
  usePageMessage(useMessage(approval, intent.phase, unread, person))
  return (
    <Page title={t('request', { id })} code="NXAPR02" sub={approval && t('request.sub', { operation: name('op', approval.operation), branch: name('branch', approval.originBranch) })}>
      <Ready
        query={query}
        permission="approval:read"
        missing={
          <Sheet>
            <EmptyState title={t('request.missing', { id })} action={<LinkButton to="/approvals">{t('title')}</LinkButton>}>
              {t('request.missingBody')}
            </EmptyState>
          </Sheet>
        }
      >
        {(data) => (
          <Sheet>
            <Section title={t('details')} note={data.approvalId}>
              <Facts
                items={[
                  { label: t('status'), value: <StatusWord code={data.status} /> },
                  data.amount !== null && data.currency !== null && { label: `${t('amount')}, ${data.currency}`, value: <strong><Money value={data.amount} currency={data.currency} /></strong> },
                  { label: t('maker'), value: person(data.maker) },
                  { label: t('requestedAt'), value: formatDateTime(data.requestedAt, language) },
                  data.checker !== null && { label: t('checker'), value: person(data.checker) },
                  data.decidedAt !== null && { label: t('decidedAt'), value: formatDateTime(data.decidedAt, language) },
                  data.reference !== null && { label: t('posted'), value: <Identifier value={data.reference} to={can('journal:read') ? `/journal/${data.reference}` : undefined} /> },
                  { label: t('policy'), value: t(`policy.${data.policyReason}`), wide: true },
                  typeof data.payload.reason === 'string' && { label: t('reason'), value: data.payload.reason, wide: true },
                  Boolean(data.decisionReason) && { label: t('decisionReason'), value: data.decisionReason, wide: true },
                ]}
              />
            </Section>
            {data.reference && can('journal:read') ? <PostedEntries reference={data.reference} /> : <Effect approval={data} />}
            {(data.status === 'PENDING' || intent.locked) && <Decision approval={data} intent={intent} unread={unread} />}
          </Sheet>
        )}
      </Ready>
    </Page>
  )
}
