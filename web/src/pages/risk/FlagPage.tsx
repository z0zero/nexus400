import type { PageProps } from '@/app/area'
import type { Journal } from '@/data/contract'
import { useParameters } from '@/data/parameters'
import { useRead } from '@/data/query'
import { useSession } from '@/data/session'
import { useRecordIntent, type IntentControls } from '@/data/useIntent'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { posting } from '@/i18n/posting.id'
import { risk } from '@/i18n/risk.id'
import { useNames } from '@/i18n/useNames'
import { usePageMessage } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { formatMoneyWithSymbol } from '@/lib/money'
import { JournalTable } from '@/pages/journal/JournalTable'
import { ActAs } from '@/ui/ActAs'
import { LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Money } from '@/ui/Money'
import { RuleLink } from '@/ui/RuleLink'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { DecisionForm } from './DecisionForm'
import { countsJournals, RULES, type RiskFlag } from './evidence'
import { FlagStatus, Limit } from './parts'
import styles from './Risk.module.css'
import { useEvidence, useFlag } from './useFlag'

const MESSAGE = { OPEN: 'message.open', CLEARED: 'message.CLEARED', ESCALATED: 'message.ESCALATED' } as const

/** The rule in words, what was measured against which limit, and about whom. */
function Why({ flag, evidence }: { flag: RiskFlag; evidence: readonly Journal[] | undefined }) {
  const t = useT(risk)
  const name = useNames()
  const language = useLanguage()
  const { rule, accountNo, cifNo, amount } = flag
  const parameters = useParameters()
  const limit = parameters?.get(RULES.find((entry) => entry.rule === rule)?.parameter ?? '')?.value
  const account = useRead('accounts/{accountNo}', { accountNo: accountNo ?? '' }, { when: accountNo !== null }).data
  const customer = useRead('customers/{cifNo}', { cifNo: cifNo ?? '' }, { when: cifNo !== null }).data
  const counts = countsJournals(rule)
  const usesEvidence = counts || rule === 'R02_STRUCTURING'
  return (
    <Section title={t('why')} note={<>{t(`rule.${rule}`)} <RuleLink flag={rule} /></>}>
      {(!usesEvidence || evidence) && <p className={styles.reason}>{t(`why.${rule}`, { measured: formatMoneyWithSymbol(amount, 'IDR'), count: evidence?.length ?? 0 })}</p>}
      <Facts
        items={[
          { label: t('why.measured'), value: counts ? evidence && t('rules.count', { count: evidence.length }) : <strong><Money value={amount} currency="IDR" symbol /></strong> },
          { label: t('why.limit'), value: <Limit rule={rule} value={limit} /> },
          accountNo !== null && { label: t('why.account'), value: <Identifier value={accountNo} /> },
          customer && { label: t('why.customer'), value: <a href={`#/customers/${customer.cifNo}`}>{customer.name}</a> },
          rule === 'R04_REACTIVATED' && Boolean(account?.reactivatedOn) && { label: t('why.reactivated'), value: formatDate(account?.reactivatedOn ?? '', language) },
          rule === 'R05_HIGH_RISK_CIF' && customer && { label: t('why.rating'), value: name('risk', customer.riskRating) },
          { label: t('why.raised'), value: formatDateTime(flag.createdAt, language) },
        ]}
      />
      <p className={styles.text}>{t('why.note')}</p>
    </Section>
  )
}

function Decided({ flag }: { flag: RiskFlag }) {
  const t = useT(risk)
  const p = useT(posting)
  const language = useLanguage()
  const { users } = useSession()
  return (
    <Facts
      items={[
        { label: t('col.status'), value: <FlagStatus status={flag.status} /> },
        { label: t('decision.by'), value: users.find(({ userId }) => userId === flag.disposedBy)?.name ?? flag.disposedBy },
        flag.disposedAt !== null && { label: t('decision.at'), value: formatDateTime(flag.disposedAt, language) },
        { label: p('reason'), value: flag.dispositionNote, wide: true },
      ]}
    />
  )
}

function Flag({ flag, intent }: { flag: RiskFlag; intent: IntentControls }) {
  const t = useT(risk)
  const { can, candidatesFor } = useSession()
  const found = useEvidence(flag)
  const evidence = found === 'UNREAD' ? undefined : found
  return (
    <Sheet>
      <Why flag={flag} evidence={evidence} />
      <Section title={t('evidence')} note={evidence && t('evidence.count', { count: evidence.length })} flush={evidence !== undefined}>
        {evidence ? <JournalTable rows={evidence} timeOnly /> : found === 'UNREAD' && <p>{t('evidence.unread')}</p>}
      </Section>
      <Section title={t('decision')} note={flag.flagId}>
        {flag.status !== 'OPEN' && !intent.locked ? (
          <Decided flag={flag} />
        ) : can('risk:dispose') ? (
          <DecisionForm flagId={flag.flagId} intent={intent} />
        ) : (
          <>
            <p>{t('decision.denied')}</p>
            <ActAs users={candidatesFor('risk:dispose')} />
          </>
        )}
      </Section>
    </Sheet>
  )
}

export default function FlagPage({ params }: PageProps) {
  const id = (params.flagId ?? '').toUpperCase()
  const t = useT(risk)
  const language = useLanguage()
  const word = useT(common)
  const p = useT(posting)
  const { query, flag } = useFlag(id)
  const intent = useRecordIntent('RISK_DISPOSITION', id)
  const { at } = intent.phase
  const unread = query.failure !== undefined && !query.fetching
  const waiting = flag?.status === 'OPEN' && (at === 'SENDING' ? 'message.sending' : at === 'DONE' && (unread ? 'message.unread' : 'message.answered'))
  usePageMessage(flag && (at === 'UNKNOWN' ? { text: word('unknown.title'), tone: 'unknown' } : waiting ? { text: p(waiting), tone: 'wait' } : { text: t(MESSAGE[flag.status]), tone: flag.status === 'OPEN' ? 'wait' : 'ok' }))
  return (
    <Page title={t('flag', { id })} code="NXRSK02" sub={flag && t('flag.sub', { rule: t(`rule.${flag.rule}`), date: formatDate(flag.businessDate, language) })}>
      <Ready query={query} permission="risk:read">
        {() =>
          flag ? (
            <Flag key={flag.flagId} flag={flag} intent={intent} />
          ) : (
            <Sheet>
              <EmptyState title={t('flag.missing', { id })} action={<LinkButton to="/risk">{t('flags')}</LinkButton>}>
                {t('flag.missing.body')}
              </EmptyState>
            </Sheet>
          )
        }
      </Ready>
    </Page>
  )
}
