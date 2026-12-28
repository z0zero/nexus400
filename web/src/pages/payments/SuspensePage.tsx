import type { PageProps } from '@/app/area'
import { approverRolesOf, railOf } from '@/data/catalog'
import type { ApprovalDetail, PayloadOf } from '@/data/contract'
import { readFresh, useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useLanguage, useT, useText } from '@/i18n/core'
import { errorText } from '@/i18n/errors'
import { payments as words } from '@/i18n/payments.id'
import { posting } from '@/i18n/posting.id'
import { useRoleList } from '@/i18n/useRoleList'
import { usePageMessage } from '@/lib/dock'
import { digitsOnly, formatAccountNo, formatDate, formatDateTime } from '@/lib/format'
import { formatMoneyWithSymbol, type Decimal } from '@/lib/money'
import { navigate } from '@/lib/router'
import { useStore } from '@/lib/store'
import { JournalEntries } from '@/pages/journal/lines'
import { AccountCombobox, AccountEcho } from '@/ui/AccountCombobox'
import { ActAs } from '@/ui/ActAs'
import { Choice } from '@/ui/Choice'
import { Facts } from '@/ui/Facts'
import { FieldRow } from '@/ui/Field'
import { Identifier } from '@/ui/Identifier'
import { accountProblem, problemsOf } from '@/ui/posting/checks'
import { PolicyNote } from '@/ui/posting/EffectBlock'
import { PreviewEntries } from '@/ui/posting/PreviewEntries'
import { textOf } from '@/ui/posting/payload'
import { usePolicy } from '@/ui/posting/usePolicy'
import { useWork } from '@/ui/posting/useWork'
import { isIdle, useWaiting } from '@/ui/posting/waiting'
import { WorkPage } from '@/ui/posting/WorkPage'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { useAccount } from '@/ui/useAccountOptions'
import { suspenseDesk } from './desks'
import { WaitingRequest } from './people'
import { suspenseLines } from './postings'
import { canReceive, type SuspenseItem } from './rules'
import { useSuspenseItem } from './useListed'
import styles from './Payments.module.css'

const CODE = 'NXPAY10'
const FORM = 'suspense-resolve'
const rp = (amount: Decimal) => formatMoneyWithSymbol(amount, 'IDR')

function ItemSheet({ item, children }: { item: SuspenseItem; children?: React.ReactNode }) {
  const t = useT(words)
  const p = useT(posting)
  const text = useText()
  const language = useLanguage()
  const { can } = useSession()
  const readable = can('journal:read')
  const incoming = useRead('journals/{reference}', { reference: item.reference }, { when: readable }).data
  const resolution = useRead('journals/{reference}', { reference: item.resolutionReference ?? '' }, { when: readable && item.resolutionReference !== null }).data
  return (
    <Sheet>
      <Section title={t('suspense.item')} note={<StatusWord code={item.status} />}>
        <p className={styles.orderId}>{item.suspenseId}</p>
        <p className={styles.meaning}>{t(item.status === 'OPEN' ? 'suspense.meaning.OPEN' : 'suspense.meaning.RESOLVED', { amount: rp(item.amount) })}</p>
      </Section>
      <Section title={t('order.details')}>
        <Facts
          layout="pairs"
          items={[
            { label: p('amount'), value: <strong>{rp(item.amount)}</strong> },
            { label: t('suspense.sender'), value: `${item.senderName}, ${item.senderBank}` },
            { label: t('suspense.to'), value: <Identifier value={item.toAccountNo} /> },
            { label: t('suspense.reason'), value: text(errorText(item.reason)) },
            { label: t('rail.single'), value: railOf(item.rail)?.name ?? item.rail },
            { label: t('suspense.arrived'), value: `${formatDate(item.businessDate, language)}` },
            item.resolvedAt !== null && { label: t('suspense.resolvedAt'), value: formatDateTime(item.resolvedAt, language) },
          ]}
        />
      </Section>
      {incoming && (
        <Section title={t('entries.incoming')} note={<Identifier value={incoming.reference} to={`/journal/${incoming.reference}`} />} flush>
          <JournalEntries title={t('entries.incoming')} lines={incoming.lines} />
        </Section>
      )}
      {resolution && (
        <Section title={t('entries.resolved')} note={<Identifier value={resolution.reference} to={`/journal/${resolution.reference}`} />} flush>
          <JournalEntries title={t('entries.resolved')} lines={resolution.lines} />
        </Section>
      )}
      {children}
    </Sheet>
  )
}

function ShowItem({ item, waiting }: { item: SuspenseItem; waiting: ApprovalDetail | undefined }) {
  const t = useT(words)
  const { candidatesFor } = useSession()
  const list = useRoleList()
  const open = item.status === 'OPEN'
  usePageMessage(open ? { text: t('suspense.message.OPEN', { amount: rp(item.amount) }), tone: 'wait' } : { text: t('suspense.message.RESOLVED', { reference: item.resolutionReference ?? '' }), tone: 'ok' })
  return (
    <Page title={t('suspense.title', { id: item.suspenseId })} code={CODE} sub={t('suspense.sub')}>
      {waiting && <WaitingRequest approval={waiting} />}
      <ItemSheet item={item}>
        {open && !waiting && (
          <Section title={t('resolve')} note={t('resolve.note')}>
            <p>{t('suspense.others', { roles: list(approverRolesOf('SUSPENSE_RESOLVE')) })}</p>
            <ActAs users={candidatesFor('suspense:resolve')} />
          </Section>
        )}
      </ItemSheet>
    </Page>
  )
}

/** Back office finds the right account or sends the money back. Either way a second person approves. */
function ResolveItem({ item }: { item: SuspenseItem }) {
  const t = useT(words)
  const p = useT(posting)
  const { user } = useSession()
  const work = useWork({
    desk: suspenseDesk(`${user?.userId}.${item.suspenseId}`),
    operation: 'SUSPENSE_RESOLVE',
    payload: ({ action, account }): PayloadOf<'SUSPENSE_RESOLVE'> => (action === 'CREDIT_ACCOUNT' ? { suspenseId: item.suspenseId, action, accountNo: digitsOnly(account) } : { suspenseId: item.suspenseId, action: 'RETURN' }),
    async check({ action, account }, client) {
      const accountNo = digitsOnly(account)
      const found = action === 'CREDIT_ACCOUNT' && accountNo.length === 12 ? await readFresh(client, 'accounts/{accountNo}', { accountNo }) : undefined
      return problemsOf([
        ['action', action ? undefined : words.ref('error.action')],
        ['account', action === 'CREDIT_ACCOUNT' ? accountProblem(account, found, 'CREDIT') : undefined, ['action']],
      ])
    },
    onPosted: () => navigate('/payments/incoming'), // the policy always asks for approval, so this is only a safeguard
  })
  const { action, account } = work.draft
  const { data: target } = useAccount(action === 'CREDIT_ACCOUNT' ? account : '')
  const policy = usePolicy('SUSPENSE_RESOLVE', action === 'CREDIT_ACCOUNT' ? item.amount : undefined) // a return has no request amount
  const { amount, rail } = item
  const lines = action === 'RETURN' ? suspenseLines(rail, undefined, amount) : target && canReceive(target) ? suspenseLines(rail, target, amount) : []
  const entries = <PreviewEntries title={p('entries')} lines={lines} waiting={t('resolve.waiting')} />
  const railName = railOf(rail)?.name ?? rail
  return (
    <WorkPage
      id={FORM}
      work={work}
      title={t('suspense.title', { id: item.suspenseId })}
      code={CODE}
      sub={t('suspense.sub')}
      back="/payments/incoming"
      resting={{ text: t('suspense.message.OPEN', { amount: rp(amount) }), tone: 'wait' }}
      reviewLabel={t('resolve.review')}
      review={{
        title: t('resolve.review.title'),
        post: p('submit'),
        policy,
        facts: [
          { label: t('suspense.item'), value: item.suspenseId },
          { label: p('amount'), value: <strong>{rp(amount)}</strong> },
          { label: t('suspense.sender'), value: `${item.senderName}, ${item.senderBank}` },
          action === 'CREDIT_ACCOUNT' ? { label: p('to'), value: `${target?.customerName ?? ''}, ${formatAccountNo(target?.accountNo ?? '')}` } : { label: t('suspense.action'), value: t('suspense.RETURN') },
        ],
        children: entries,
      }}
      aside={
        <>
          {entries}
          <PolicyNote policy={policy} />
        </>
      }
      after={<ItemSheet item={item} />}
    >
      <Choice
        id={`${FORM}-action`}
        label={t('suspense.question')}
        value={action}
        readOnly={work.readOnly}
        error={work.errorOf('action')}
        onChange={(next) => work.change({ action: next })}
        options={[
          { value: 'CREDIT_ACCOUNT', label: t('suspense.CREDIT_ACCOUNT'), detail: t('suspense.CREDIT_ACCOUNT.text') },
          { value: 'RETURN', label: t('suspense.RETURN'), detail: t('suspense.RETURN.text', { bank: item.senderBank, rail: railName }) },
        ]}
      />
      {action === 'CREDIT_ACCOUNT' && (
        <FieldRow id={`${FORM}-account`} label={p('to')} error={work.errorOf('account')} hint={<AccountEcho text={account} />}>
          <AccountCombobox id={`${FORM}-account`} invalid={work.errorOf('account') !== undefined} readOnly={work.readOnly} hinted label={p('to')} value={account} onChange={(next) => work.change({ account: next })} />
        </FieldRow>
      )}
    </WorkPage>
  )
}

export default function SuspensePage({ params }: PageProps) {
  const id = params.suspenseId ?? ''
  const t = useT(words)
  const { user, can } = useSession()
  const { query, item } = useSuspenseItem(id)
  const pending = useWaiting('SUSPENSE_RESOLVE', ({ payload }) => textOf(payload, 'suspenseId') === id)
  const idle = isIdle(useStore(suspenseDesk(`${user?.userId}.${id}`).intent).phase)
  if (item) {
    const waiting = item.status === 'OPEN' ? pending : undefined
    return item.status === 'OPEN' && can('suspense:resolve') && !(waiting && idle) ? <ResolveItem item={item} /> : <ShowItem item={item} waiting={waiting} />
  }
  return (
    <Page title={t('suspense.title', { id })} code={CODE}>
      <Sheet>
        <Ready query={query} permission="recon:read">
          {() => <EmptyState title={t('suspense.missing', { id })}>{t('suspense.missingBody')}</EmptyState>}
        </Ready>
      </Sheet>
    </Page>
  )
}
