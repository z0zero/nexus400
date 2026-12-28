import { useEffect, useState } from 'react'
import { useBank } from '@/data/context'
import { audit } from '@/i18n/audit.id'
import { common } from '@/i18n/common.id'
import { useLanguage, useT } from '@/i18n/core'
import { useNames } from '@/i18n/useNames'
import { formatDate } from '@/lib/format'
import { Button, ButtonRow } from '@/ui/Button'
import { FieldRow, Select } from '@/ui/Field'
import { Section } from '@/ui/Sheet'
import { Notice } from '@/ui/States'
import styles from './Audit.module.css'
import { alterCopy, isIntact, readSealed, sealedLine, sealedPart, verifyChain, type Altered, type AuditRecord, type Change, type Rewrite, type SealCheck } from './seal'

type Sealed = Awaited<ReturnType<typeof readSealed>>
interface Trial extends Altered {
  change: Change
  checks: readonly SealCheck[]
  lastBefore: string
}

/** The records one can pick from. The oldest are the interesting ones, because every later seal builds on them. */
const CHOICE = 60

/** The line that goes into the digest, with the changed part standing out. */
function SealedLine({ record, change }: { record: AuditRecord; change: Change }) {
  const line = sealedLine(record)
  if (change === 'removed') return line
  const part = sealedPart(record, change)
  const [before, after] = line.split(part)
  return (
    <>
      {before}
      <mark className={styles.changed}>{part}</mark>
      {after}
    </>
  )
}

function Verdict({ trial }: { trial: Trial }) {
  const t = useT(audit)
  const language = useLanguage()
  const { checks, before, after, change, lastBefore } = trial
  const position = checks.findIndex((check) => !isIntact(check))
  const broken = checks[position]
  // The two digests that should be equal: of one seal, of two neighbours, or of the chain and its outside copy.
  const digests = !broken
    ? { stored: ['try.last.before', lastBefore], now: ['try.last.after', checks.at(-1)?.seal.digest] }
    : broken.own
      ? { stored: ['try.link.start', broken.seal.previousDigest], now: ['try.link.before', checks[position - 1]?.seal.digest] }
      : { stored: ['try.own.stored', broken.seal.digest], now: ['try.own.now', broken.recomputed] }
  return (
    <div className={styles.result}>
      <Notice tone={broken ? 'posted' : 'unknown'} title={broken ? t(broken.own ? 'try.found.link' : 'try.found.own', { date: formatDate(broken.seal.businessDate, language) }) : t('try.missed')} takeFocus>
        {!broken && <p>{t('try.missed.body')}</p>}
      </Notice>
      <dl className={styles.lines}>
        <div>
          <dt>{t('try.before')}</dt>
          <dd className={styles.long}>
            <SealedLine record={before} change={change} />
          </dd>
        </div>
        <div>
          <dt>{t('try.after')}</dt>
          <dd className={after && styles.long}>{after ? <SealedLine record={after} change={change} /> : t('try.removed', { no: before.auditNo })}</dd>
        </div>
        {[digests.stored, digests.now].map(([label, digest]) => (
          <div key={label}>
            <dt>{t(label as 'try.own.stored')}</dt>
            <dd className={styles.long}>{digest}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Shows what the seal is worth: which change it finds, and which one only an outside copy of the last digest finds. */
export function AlteredCopy() {
  const t = useT(audit)
  const word = useT(common)
  const name = useNames()
  const { client } = useBank()
  const [sealed, setSealed] = useState<Sealed>()
  const [auditNo, setAuditNo] = useState('')
  const [change, setChange] = useState<Change>('user')
  const [rewrite, setRewrite] = useState<Rewrite>('NONE')
  const [trial, setTrial] = useState<Trial>()

  useEffect(() => {
    let open = true
    readSealed(client).then(
      (found) => open && setSealed(found),
      () => undefined, // the page already shows why nothing can be read
    )
    return () => {
      open = false
    }
  }, [client])

  if (!sealed || sealed.records.length === 0) return null
  const chosen = Number(auditNo) || sealed.records[0]!.auditNo
  const run = async () => {
    const altered = await alterCopy(sealed.seals, sealed.records, chosen, change, rewrite)
    setTrial({ ...altered, change, checks: await verifyChain(altered.seals, altered.records), lastBefore: sealed.seals.at(-1)?.digest ?? '' })
  }
  /** A new choice makes the shown result outdated. */
  const choose = (apply: () => void) => {
    apply()
    setTrial(undefined)
  }
  return (
    <Section title={t('try')} note={t('try.note')}>
      <p>{t('try.intro')}</p>
      <div className={styles.form}>
        <FieldRow id="try-record" label={t('try.record')}>
          <Select id="try-record" value={String(chosen)} onChange={(event) => choose(() => setAuditNo(event.target.value))}>
            {sealed.records.slice(0, CHOICE).map((record) => (
              <option key={record.auditNo} value={record.auditNo}>
                {t('try.record.option', { no: record.auditNo, operation: name('op', record.operation), outcome: word(`status.${record.outcome}`) })}
              </option>
            ))}
          </Select>
        </FieldRow>
        <FieldRow id="try-change" label={t('try.change')}>
          <Select id="try-change" value={change} onChange={(event) => choose(() => setChange(event.target.value as Change))}>
            {(['user', 'outcome', 'removed'] as const).map((value) => (
              <option key={value} value={value}>
                {t(`try.change.${value}`)}
              </option>
            ))}
          </Select>
        </FieldRow>
        <FieldRow id="try-rewrite" label={t('try.rewrite')}>
          <Select id="try-rewrite" value={rewrite} onChange={(event) => choose(() => setRewrite(event.target.value as Rewrite))}>
            {(['NONE', 'ONE', 'ALL'] as const).map((value) => (
              <option key={value} value={value}>
                {t(`try.rewrite.${value}`)}
              </option>
            ))}
          </Select>
        </FieldRow>
        <ButtonRow>
          <Button onClick={() => void run()}>{t('try.run')}</Button>
        </ButtonRow>
      </div>
      {trial && <Verdict trial={trial} />}
    </Section>
  )
}
