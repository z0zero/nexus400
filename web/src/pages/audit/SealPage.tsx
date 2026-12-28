import { useState } from 'react'
import { useBank } from '@/data/context'
import { useRead } from '@/data/query'
import { audit } from '@/i18n/audit.id'
import { useLanguage, useT } from '@/i18n/core'
import { nav } from '@/i18n/nav.id'
import { usePageMessage, usePrimaryAction, type Message } from '@/lib/dock'
import { formatDate, formatDateTime } from '@/lib/format'
import { COMPACT, useMedia } from '@/lib/useMedia'
import { LinkButton } from '@/ui/Button'
import { Facts } from '@/ui/Facts'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState, Ready } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { AlteredCopy } from './AlteredCopy'
import styles from './Audit.module.css'
import { isIntact, readSealed, verifyChain, type AuditSeal, type SealCheck } from './seal'

/** The start of a digest identifies it on screen. The detail of the row has all of it. */
const short = (digest: string) => `${digest.slice(0, 16)}…`

function CheckWord({ check }: { check: SealCheck | undefined }) {
  const t = useT(audit)
  if (!check) return <StatusWord code="DRAFT" word={t('check.none')} />
  if (isIntact(check)) return <StatusWord code="PASS" word={t('check.intact')} />
  return <StatusWord code="FAIL" word={t(check.own ? 'check.link' : 'check.own')} />
}

export function SealTable({ seals, checks }: { seals: readonly AuditSeal[]; checks: readonly SealCheck[] }) {
  const t = useT(audit)
  const language = useLanguage()
  const compact = useMedia(COMPACT)
  const columns: readonly Column<AuditSeal>[] = [
    { id: 'date', header: t('seal.date'), slot: 'primary', cell: ({ businessDate }) => <strong>{formatDate(businessDate, language)}</strong> },
    {
      id: 'records',
      header: t('seal.records'),
      slot: 'meta',
      cell: ({ firstAuditNo, lastAuditNo }) => (firstAuditNo === null || lastAuditNo === null ? t('seal.empty') : <span className="nowrap">{t('seal.range', { first: firstAuditNo, last: lastAuditNo })}</span>),
    },
    ...(compact ? [] : [{ id: 'count', header: t('seal.count'), align: 'end', slot: 'amount', cell: ({ recordCount }: AuditSeal) => recordCount } as const]),
    { id: 'digest', header: t('seal.digest'), slot: 'metaEnd', cell: ({ digest }) => <span className={styles.digest} title={digest}>{short(digest)}</span> },
    { id: 'previous', header: t('seal.previous'), cell: ({ previousDigest }) => (previousDigest === null ? t('seal.first') : <span className={styles.digest} title={previousDigest}>{short(previousDigest)}</span>) },
    // The range of records already says how many there are, and the time of sealing plays no part in the check.
    ...(compact ? [] : [{ id: 'at', header: t('seal.at'), cell: ({ sealedAt }: AuditSeal) => <span className="nowrap">{formatDateTime(sealedAt, language)}</span> }]),
    { id: 'check', header: t('seal.check'), slot: 'status', cell: (seal) => <CheckWord check={checks.find((check) => check.seal.businessDate === seal.businessDate)} /> },
  ]
  return <LedgerTable caption={t('seals')} columns={columns} rows={seals} rowKey={({ businessDate }) => businessDate} rowName={({ businessDate }) => formatDate(businessDate, language)} />
}

export default function SealPage() {
  const t = useT(audit)
  const title = useT(nav)
  const language = useLanguage()
  const { client } = useBank()
  const [checks, setChecks] = useState<readonly SealCheck[]>([])
  const [running, setRunning] = useState(false)
  const [unread, setUnread] = useState(false)
  const query = useRead('audit/seals', { size: 200 })
  const { data: records } = useRead('audit', { size: 1 })
  const seals = query.data?.items ?? []
  const covered = seals[0]?.lastAuditNo ?? 0
  const able = globalThis.crypto?.subtle !== undefined

  const verify = async () => {
    setRunning(true)
    setUnread(false)
    try {
      const sealed = await readSealed(client)
      setChecks(await verifyChain(sealed.seals, sealed.records))
    } catch {
      // An earlier result says nothing about the records of now.
      setChecks([])
      setUnread(true)
    } finally {
      setRunning(false)
    }
  }
  const broken = checks.filter((check) => !isIntact(check)).length
  const message = (): Message => {
    if (running) return { text: t('verify.running', { count: covered }) }
    if (unread) return { text: t('verify.unread'), tone: 'fail' }
    if (checks.length === 0) return { text: t(able ? 'message.seal' : 'verify.unavailable') }
    return broken === 0 ? { text: t('message.intact', { count: checks.length }), tone: 'ok' } : { text: t('message.broken', { count: broken }), tone: 'fail' }
  }
  usePageMessage(seals.length > 0 ? message() : undefined)
  usePrimaryAction(seals.length > 0 && able ? { label: t('verify'), run: () => void verify(), busy: running } : undefined)

  return (
    <Page title={t('seal')} code="NXAUD02" sub={t('seal.sub')} tools={<LinkButton to="/audit">{title('audit')}</LinkButton>}>
      <Sheet busy={running}>
        <Ready query={query} permission="audit:read">
          {({ items, total }) => (
            <>
              <Section title={t('seal.covers')}>
                <Facts
                  items={[
                    { label: t('seal.sealed'), value: covered },
                    { label: t('seal.waiting'), value: (records?.total ?? 0) - covered },
                    { label: t('seal.last'), value: items[0] ? formatDate(items[0].businessDate, language) : t('seal.last.none') },
                  ]}
                />
                <p className={styles.note}>
                  {t('seal.explain')} {t('seal.explain.batch')}
                </p>
              </Section>
              {total === 0 ? (
                <EmptyState title={t('seals.none.title')} action={<LinkButton to="/batch">{t('seals.none.action')}</LinkButton>}>
                  {t('seals.none.body')}
                </EmptyState>
              ) : (
                <>
                  <Section title={t('seals')} note={t('seals.count', { count: total })} flush>
                    <SealTable seals={items} checks={checks} />
                  </Section>
                  {able && <AlteredCopy key={items[0]?.digest} />}
                </>
              )}
            </>
          )}
        </Ready>
      </Sheet>
    </Page>
  )
}
