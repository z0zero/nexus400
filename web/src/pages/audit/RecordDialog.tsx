import { useSession } from '@/data/session'
import { audit } from '@/i18n/audit.id'
import { common } from '@/i18n/common.id'
import { useLanguage, useT, useText } from '@/i18n/core'
import { errorTextOfCode, symbolOfCode } from '@/i18n/errors'
import { useNames } from '@/i18n/useNames'
import { formatDate, formatDateTime, formatDuration } from '@/lib/format'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { Identifier } from '@/ui/Identifier'
import { RuleLink } from '@/ui/RuleLink'
import { Section, Sheet } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import styles from './Audit.module.css'
import type { AuditRecord } from './seal'

/** Outcome of a command with its replay mark, in the list and in the detail. */
export function RecordOutcome({ record }: { record: AuditRecord }) {
  const t = useT(audit)
  const word = useT(common)
  return <StatusWord code={record.outcome} word={record.replayed ? `${word(`status.${record.outcome}`)}, ${t('replayed')}` : undefined} />
}

/** Every field of one record. sealedOn is the business date of the seal that covers it. */
export function RecordDialog({ record, sealedOn, onClose }: { record: AuditRecord; sealedOn: string | undefined; onClose: () => void }) {
  const t = useT(audit)
  const text = useText()
  const name = useNames()
  const language = useLanguage()
  const { users } = useSession()
  const person = users.find(({ userId }) => userId === record.userId)?.name
  return (
    <Dialog title={t('record', { no: record.auditNo })} onClose={onClose} size="side" flush>
      <Sheet>
        <Section title={t('record.what')}>
          <Facts
            items={[
              { label: t('record.operation'), value: <strong>{name('op', record.operation)}</strong> },
              { label: t('record.outcome'), value: <RecordOutcome record={record} /> },
              record.reference !== null && { label: t('record.journal'), value: <Identifier value={record.reference} to={`/journal/${record.reference}`} /> },
              record.approvalId !== null && { label: t('record.approval'), value: <Identifier value={record.approvalId} to={`/approvals/${record.approvalId}`} /> },
              record.errorCode !== null && {
                label: t('record.reason'),
                wide: true,
                value: (
                  <>
                    {text(errorTextOfCode(record.errorCode))} <span className="mono">{record.errorCode}</span> <RuleLink error={symbolOfCode(record.errorCode)} />
                  </>
                ),
              },
            ]}
          />
          {(record.replayed || record.errorCode !== null) && <p className={styles.note}>{t(record.replayed ? 'record.replay' : 'record.none')}</p>}
        </Section>
        <Section title={t('record.who')}>
          <Facts
            items={[
              { label: t('record.user'), value: person ? `${person} (${record.userId})` : record.userId },
              { label: t('record.role'), value: name('role', record.role) },
              { label: t('record.branch'), value: `${name('branch', record.branch)} ${record.branch}` },
              { label: t('record.channel'), value: name('channel', record.channel) },
            ]}
          />
        </Section>
        <Section title={t('record.when')}>
          <Facts
            items={[
              { label: t('record.at'), value: formatDateTime(record.occurredAt, language) },
              { label: t('record.date'), value: formatDate(record.businessDate, language) },
              { label: t('record.duration'), value: formatDuration(record.executionMs) },
            ]}
          />
        </Section>
        <Section title={t('record.request')}>
          <Facts
            items={[
              { label: t('record.key'), value: record.requestKey === null ? t('record.key.none') : <span className={styles.long}>{record.requestKey}</span>, wide: true },
              { label: t('record.correlation'), value: <span className={styles.long}>{record.correlationId}</span>, wide: true },
              { label: t('record.digest'), value: <span className={styles.long}>{record.payloadDigest}</span>, wide: true },
            ]}
          />
          <p className={styles.note}>{t('record.digest.note')}</p>
        </Section>
        <Section title={t('record.seal')}>
          <p>{sealedOn ? t('record.sealed', { date: formatDate(sealedOn, language) }) : t('record.unsealed')}</p>
        </Section>
      </Sheet>
    </Dialog>
  )
}
