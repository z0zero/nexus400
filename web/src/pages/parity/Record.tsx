import { useState, type ReactNode } from 'react'
import { useLanguage, useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { formatDateTime, formatDayOf } from '@/lib/format'
import { formatDecimal } from '@/lib/money'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { TwoLines } from '@/ui/TwoLines'
import { Command } from './Command'
import type { Document, EvidenceFile } from './evidence'
import styles from './Parity.module.css'

export const count = (value: number): string => formatDecimal(String(value), 0)
/** Measured values keep the digits of the file. A column gives all of them the same number of decimals. */
export const measured = (value: number, decimals = 0): string => formatDecimal(String(value), decimals)

type Recording = Pick<Document, 'finishedAt' | 'commit'>

/** Date and commit stand beside every recorded figure. */
export function Recorded({ of }: { of: Recording }) {
  const t = useT(parity)
  const language = useLanguage()
  return <TwoLines second={<span className="mono">{t('recorded.commit', { commit: of.commit.slice(0, 7) })}</span>}>{formatDateTime(of.finishedAt, language)}</TwoLines>
}

/** The same under a name, for a table that has no room for a column of its own. */
export function RecordedUnder({ of, children }: { of: Recording | undefined; children: ReactNode }) {
  const t = useT(parity)
  const language = useLanguage()
  return (
    <TwoLines
      second={
        of && (
          <>
            {formatDayOf(of.finishedAt, language)}
            <span className={styles.small}>{t('recorded.commit', { commit: of.commit.slice(0, 7) })}</span>
          </>
        )
      }
    >
      {children}
    </TwoLines>
  )
}

/** Names of products are the same in every language. A value that names its product itself needs none. */
const PRODUCTS: Readonly<Record<string, string>> = { node: 'Node.js', v8: 'V8', java: 'Java', python: 'Python', docker: 'Docker', springBoot: 'Spring Boot', kernel: 'Linux', database: 'PostgreSQL', server: 'Nexus400' }
const MACHINE = ['processors', 'model', 'memoryMiB', 'notice']

function useMachine({ environment = {}, hardware = {}, versions = {} }: Document): { machine: string | undefined; software: string } {
  const t = useT(parity)
  const all: Readonly<Record<string, string | number>> = { ...versions, ...environment, ...hardware }
  const software = Object.entries(all).filter(([name]) => !MACHINE.includes(name))
  return {
    machine: all.processors === undefined ? undefined : t('record.machine.value', { processors: all.processors, model: all.model ?? '', memory: measured(Number(all.memoryMiB)) }),
    software: software.map(([name, value]) => (/^\d/.test(String(value)) ? `${PRODUCTS[name] ?? name} ${value}` : String(value))).join(', '),
  }
}

const textOf = (document: Document, name: string): string | undefined => (typeof document[name] === 'string' ? document[name] : undefined)

interface RecordProps {
  name: string
  file: EvidenceFile & { document: Document }
  limits: readonly string[]
}

/** Everything a person needs to judge a recorded result, or to record it again. */
export function RecordDialog({ name, file: { entry, document }, limits, onClose }: RecordProps & { onClose: () => void }) {
  const t = useT(parity)
  const language = useLanguage()
  const { machine, software } = useMachine(document)
  const inner = textOf(document, 'engineCommand') ?? textOf(document, 'suiteCommand') ?? textOf(document, 'trialCommand')
  const product = document.product as { name: string; version: string } | null | undefined
  const notice = document.environment?.notice
  const load = document.loadAverage
  return (
    <Dialog title={t('record.of', { name })} onClose={onClose} size="wide">
      <Facts
        items={[
          { label: t('record.finished'), value: formatDateTime(document.finishedAt, language) },
          !!product && { label: t('record.product'), value: `${product.name} ${product.version}` },
          machine !== undefined && { label: t('record.machine'), value: machine, wide: true },
          { label: t('record.software'), value: software, wide: true },
          load && { label: t('record.load'), value: t('record.load.value', { before: measured(load.before[0]!), after: measured(load.after[0]!) }), wide: true },
          { label: t('record.commit'), value: <span className={styles.digest}>{document.commit}</span>, wide: true },
          { label: t('record.command'), value: <Command text={document.command} />, wide: true },
          inner !== undefined && { label: t('record.inner'), value: <Command text={inner} />, wide: true },
          { label: t('record.file'), value: <span className={styles.digest}>{entry.path}</span>, wide: true },
          { label: t('record.digest'), value: <span className={styles.digest}>{entry.sha256}</span>, wide: true },
          (limits.length > 0 || notice !== undefined) && {
            label: t('record.limits'),
            value: (
              <ul className={styles.limits}>
                {limits.map((text) => (
                  <li key={text}>{text}</li>
                ))}
                {notice !== undefined && <li lang="en">{notice}</li>}
              </ul>
            ),
            wide: true,
          },
        ]}
      />
    </Dialog>
  )
}

/** Stands under a measurement: when, which commit, which machine, and what the figures do not say. */
export function Source({ name, file, limits, actions }: RecordProps & { actions?: ReactNode }) {
  const t = useT(parity)
  const language = useLanguage()
  const [open, setOpen] = useState(false)
  const { machine } = useMachine(file.document)
  return (
    <div className={styles.source}>
      <ul className={styles.limits} aria-label={t('record.limits')}>
        {limits.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <p className="help">
        {t('recorded')} {formatDateTime(file.document.finishedAt, language)}, <span className="mono">{t('recorded.commit', { commit: file.document.commit.slice(0, 7) })}</span>
        {machine !== undefined && <>, {machine}</>}
      </p>
      <div className={styles.sourceActions}>
        <Button onClick={() => setOpen(true)}>{t('record')}</Button>
        {actions}
      </div>
      {open && <RecordDialog name={name} file={file} limits={limits} onClose={() => setOpen(false)} />}
    </div>
  )
}
