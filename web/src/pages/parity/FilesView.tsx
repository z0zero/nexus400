import { Fragment, useState } from 'react'
import { useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { LedgerTable, type Column } from '@/ui/LedgerTable'
import { Pick } from '@/ui/Pick'
import { Section } from '@/ui/Sheet'
import { Notice } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { TwoLines } from '@/ui/TwoLines'
import type { Document, Evidence, EvidenceFile } from './evidence'
import { Outcome, type Result } from './Outcome'
import styles from './Parity.module.css'
import { Recorded, RecordDialog } from './Record'

type Read = EvidenceFile & { document: Document }
const isRead = (file: EvidenceFile): file is Read => file.document?.finishedAt !== undefined

/** A path breaks behind a slash before it breaks inside a name. */
const Path = ({ path }: { path: string }) => path.split('/').map((part, position) => <Fragment key={part}>{position > 0 && <>/<wbr /></>}{part}</Fragment>)

export function FilesView({ evidence }: { evidence: Evidence }) {
  const t = useT(parity)
  const [shown, setShown] = useState<Read>()
  const open = (file: EvidenceFile) => isRead(file) && setShown(file)
  const checked = evidence.files.filter(({ intact }) => intact !== undefined)
  const changed = checked.filter(({ intact }) => !intact).length
  const name = ({ entry }: EvidenceFile) => entry.path.replace(/^evidence\//, '')
  const columns: readonly Column<EvidenceFile>[] = [
    { id: 'path', header: t('files.path'), slot: 'primary', width: '26%', cell: (file) => <span className={styles.digest}>{isRead(file) ? <Pick onClick={() => setShown(file)}><Path path={name(file)} /></Pick> : <Path path={name(file)} />}</span>, brief: name },
    { id: 'class', header: t('class'), slot: 'meta', width: '15%', cell: ({ entry }) => entry.evidenceClass && t(`class.${entry.evidenceClass}`) },
    { id: 'result', header: t('result'), width: '11%', cell: ({ entry }) => entry.result && <TwoLines second={entry.contract === 'OLDER' && t('files.older')}><Outcome result={entry.result as Result} /></TwoLines> },
    { id: 'recorded', header: t('recorded'), width: '21%', cell: ({ document }) => document?.finishedAt && <Recorded of={document} /> },
    {
      id: 'digest',
      header: t('files.digest'),
      slot: 'status',
      cell: ({ entry, intact }) => (
        <>
          <StatusWord code={intact === undefined ? 'INACTIVE' : intact ? 'PASS' : 'FAIL'} word={t(intact === undefined ? 'files.unread' : intact ? 'files.same' : 'files.other')} />
          <span className={styles.small}>{entry.sha256}</span>
        </>
      ),
      // The notice above counts the digests. A row of a phone has one status, and that is the result unless the file has changed.
      brief: ({ entry, intact }) => (intact === false || !entry.result ? <StatusWord code={intact ? 'PASS' : intact === undefined ? 'INACTIVE' : 'FAIL'} word={t(intact ? 'files.same' : intact === undefined ? 'files.unread' : 'files.other')} /> : <Outcome result={entry.result as Result} />),
    },
  ]
  return (
    <>
      <Section title={t('files.title')} note={t('files.note')}>
        <Notice tone={changed > 0 ? 'fail' : 'posted'} title={changed > 0 ? t('files.changed', { count: changed }) : t('files.intact', { count: checked.length })}>
          <p>{t('files.body')}</p>
          <p className={styles.reason}>
            {t('files.contract')}
            <span className={styles.digest}>{evidence.contracts}</span>
          </p>
        </Notice>
      </Section>
      <Section title={t('files')} note="evidence/" flush>
        <LedgerTable caption={t('files')} columns={columns} rows={evidence.files} rowKey={({ entry }) => entry.path} rowName={name} onOpen={open} canOpen={isRead} />
      </Section>
      {shown && <RecordDialog name={name(shown)} file={shown} limits={[]} onClose={() => setShown(undefined)} />}
    </>
  )
}
