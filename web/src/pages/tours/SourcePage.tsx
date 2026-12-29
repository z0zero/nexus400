import { use, useState } from 'react'
import type { PageProps } from '@/app/area'
import { useT } from '@/i18n/core'
import { sources } from '@/i18n/sources.id'
import { usePageMessage } from '@/lib/dock'
import { Button, LinkButton } from '@/ui/Button'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Page, Section, Sheet } from '@/ui/Sheet'
import { EmptyState } from '@/ui/States'
import { isComment, linesOf, sourceOf, SOURCES, type Lines, type Source, type SourceFile } from './sources'
import styles from './Tours.module.css'

/** One promise per file, so that a page that comes back does not load it again. */
const loading = new Map<string, Promise<string>>()
function textOf({ path, load }: SourceFile): Promise<string> {
  let text = loading.get(path)
  if (!text) {
    text = load().then((module) => module.default)
    loading.set(path, text)
    // A lost connection must not stay for the rest of the visit.
    text.catch(() => loading.delete(path))
  }
  return text
}

/** Lines as they stand in the file. Only comments look different, because the words in them are the ones to read. */
function Code({ file, first, lines }: { file: SourceFile } & Lines) {
  const t = useT(sources)
  return (
    <div className={styles.code} role="region" tabIndex={0} aria-label={t('code', { path: file.path, from: first, to: first + lines.length - 1 })}>
      <pre translate="no" style={{ counterReset: `line ${first - 1}` }}>
        {lines.map((line, index) => (
          <code key={index} className={isComment(file.kind, line) ? styles.comment : undefined}>
            {line || ' '}
          </code>
        ))}
      </pre>
    </div>
  )
}

function File({ source, file }: { source: Source; file: SourceFile }) {
  const t = useT(sources)
  const [whole, setWhole] = useState(false)
  const text = use(textOf(file))
  const key = (id: string) => `${source.id}.${id}` as Parameters<typeof t>[0]
  const note = (id: string) => `${source.id}.${id}.note` as Parameters<typeof t>[0]
  const all = text.replace(/\n$/, '').split('\n')
  return (
    <section className={styles.file} aria-label={file.path}>
      <header className={styles.head}>
        <h2 className="mono">{file.path}</h2>
        <span>{t('lines.whole', { count: all.length })}</span>
        <Button look="quiet" aria-pressed={whole} onClick={() => setWhole(!whole)}>
          {t(whole ? 'passages' : 'whole')}
        </Button>
      </header>
      {whole ? (
        <Code file={file} first={1} lines={all} />
      ) : (
        file.passages.map((passage) => {
          const found = linesOf(text, passage)
          return (
            <Section key={passage.id} title={t(key(passage.id))} note={found && t('lines', { from: found.first, to: found.first + found.lines.length - 1 })} flush>
              <p className={styles.margin}>{t(note(passage.id))}</p>
              {found && <Code file={file} {...found} />}
            </Section>
          )
        })
      )}
    </section>
  )
}

/** Passages of real files, with a note beside each. The files come with the application, so a page always fits its version. */
export default function SourcePage({ params }: PageProps) {
  const t = useT(sources)
  const source = sourceOf(params.source)
  usePageMessage({ text: source ? t(`message.${source.mode}`) : t('missing') })
  if (!source) {
    return (
      <Page title={t('missing')} code="NXTOU03">
        <Sheet>
          <EmptyState title={params.source ?? ''} action={<LinkButton to="/tours/ibmi">{t('tour')}</LinkButton>}>
            {t('missing.body')}
          </EmptyState>
        </Sheet>
      </Page>
    )
  }
  const next = SOURCES[SOURCES.indexOf(source) + 1]
  return (
    <Page title={t(source.id as Parameters<typeof t>[0])} code="NXTOU03" sub={t('sub')} tools={<ProvenanceTag mode={source.mode} />}>
      <Sheet>
        {source.files.map((file) => (
          <File key={file.path} source={source} file={file} />
        ))}
      </Sheet>
      {next && (
        <p className={styles.nextSource}>
          <LinkButton to={`/tours/source/${next.id}`}>{`${t('next')}: ${t(next.id as Parameters<typeof t>[0])}`}</LinkButton>
        </p>
      )}
    </Page>
  )
}
