import type { JournalDetail } from '@/data/contract'
import { ruleOf } from '@/data/rules'
import { useSession } from '@/data/session'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { journal } from '@/i18n/journal.id'
import { risk } from '@/i18n/risk.id'
import { useNames } from '@/i18n/useNames'
import { useRemark } from '@/i18n/useRemark'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { CopyButton } from '@/ui/CopyButton'
import { totalsOf } from '@/ui/Entries'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { Money } from '@/ui/Money'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Section, Sheet } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import { Timeline } from '@/ui/Timeline'
import { JournalEntries } from './lines'
import styles from './Journal.module.css'

/** The whole story of one journal: what, by whom, which lines, in which order. Used by the page and by the sheet. */
export function TransactionView({ transaction }: { transaction: JournalDetail }) {
  const t = useT(journal)
  const r = useT(risk)
  const word = useT(common)
  const name = useNames()
  const language = useLanguage()
  const { mode, users } = useSession()
  const { reference, currency, amount, status, reversalOf, reversedBy, checker, approvalId, orderId, requestKey, correlationId, lines, events, riskFlags } = transaction
  const person = (userId: string) => users.find((user) => user.userId === userId)?.name ?? userId
  const { difference } = totalsOf(lines)
  const remark = useRemark()(transaction)
  const rule = ruleOf({ code: transaction.txnCode })
  return (
    <Sheet>
      <Section title={t('summary')} note={reference}>
        <Facts
          items={[
            { label: `${t('amount')}, ${currency}`, value: <strong className={styles.lead}><Money value={amount} currency={currency} /></strong> },
            {
              label: t('status'),
              value: (
                <>
                  <StatusWord code={status} />{' '}
                  {reversedBy && <Identifier value={reversedBy} to={`/journal/${reversedBy}`} label={t('reversedBy', { reference: reversedBy })} />}
                </>
              ),
            },
            reversalOf !== null && { label: t('reverses', { reference: '' }).trim(), value: <Identifier value={reversalOf} to={`/journal/${reversalOf}`} /> },
            { label: t('postedAt'), value: formatDateTime(transaction.postedAt, language) },
            { label: t('businessDate'), value: formatDate(transaction.businessDate, language) },
            transaction.valueDate !== transaction.businessDate && { label: t('valueDate'), value: formatDate(transaction.valueDate, language) },
            { label: t('channel'), value: name('channel', transaction.channel) },
            { label: t('maker'), value: person(transaction.maker) },
            checker !== null && { label: t('checker'), value: person(checker) },
            approvalId !== null && { label: t('approval'), value: <Identifier value={approvalId} to={`/approvals/${approvalId}`} /> },
            rule !== undefined && { label: word('rule'), value: <Identifier value={rule} to={`/rules/${rule}`} /> },
            orderId !== null && { label: t('order'), value: <Identifier value={orderId} /> },
            mode && { label: t('engine'), value: <ProvenanceTag mode={mode} /> },
            remark !== '' && { label: t('narrative'), value: remark, wide: true },
          ]}
        />
      </Section>
      <Section title={t('lines')} note={t('lines.count', { count: lines.length, difference: formatMoney(difference, currency) })} flush>
        <JournalEntries title={t('lines.title')} lines={lines} />
      </Section>
      <Section title={t('timeline')} note={t('timeline.note')}>
        <Timeline
          label={t('timeline')}
          events={events.map((event, index) => ({
            id: `${event.type}-${index}`,
            time: formatTime(event.at, true),
            title: t(`event.${event.type}`),
            mark: event.type === 'POSTED' ? 'done' : event.type === 'REVERSED' ? 'undone' : undefined,
            detail: [event.user && person(event.user), event.reference !== reference && event.reference].filter(Boolean).join(', '),
          }))}
        />
      </Section>
      {riskFlags !== null && riskFlags.length > 0 && (
        <Section title={t('flags')}>
          <ul>
            {riskFlags.map((flag) => (
              <li key={flag.flagId}>
                <Identifier value={flag.flagId} to={`/risk/${flag.flagId}`} /> {r(`rule.${flag.rule}`)}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {(requestKey || correlationId) && (
        <Section title={t('trace')} note={t('trace.note')}>
          <Facts
            layout="pairs"
            items={[
              requestKey !== null && { label: t('requestKey'), value: <><span className={`mono ${styles.key}`}>{requestKey}</span> <CopyButton value={requestKey} /></> },
              correlationId !== null && { label: t('correlationId'), value: <span className={`mono ${styles.key}`}>{correlationId}</span> },
            ]}
          />
        </Section>
      )}
    </Sheet>
  )
}
