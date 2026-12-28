import { useMemo, useState, type ReactNode } from 'react'
import type { Engine, Passage, RuleArea, RuleBody, Source } from '@/data/rules'
import { useLanguage, useT } from '@/i18n/core'
import { rules } from '@/i18n/rules.id'
import { COMPARE, useMedia } from '@/lib/useMedia'
import { Button } from '@/ui/Button'
import { cx } from '@/ui/cx'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Section } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import { Tabs } from '@/ui/Tabs'
import { highlight } from './highlight'
import styles from './Rules.module.css'

const ENGINES = ['rpg', 'java', 'ts'] as const
/** An excerpt longer than this shows its beginning first, except where it stands beside the others. */
const LONG = 48
const FIRST = 32
/** Deeper lines of a wrapped excerpt start here, so that a phone keeps room for the code. */
const DEEPEST = 16

/** The specification marks a few words with stars and names with backticks. Nothing else of Markdown occurs in it. */
export function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) =>
    part.startsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part.startsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part,
  )
}

function SpecPassage({ passage }: { passage: Passage }) {
  const t = useT(rules)
  const [whole, setWhole] = useState(false)
  const { section, title, line, before, text, after, cells } = passage
  const more = before !== '' || after !== ''
  return (
    <figure className={styles.passage}>
      <blockquote lang="en">
        {cells ? (
          <p>
            <code className={styles.first}>{cells[0]}</code> {inline(cells.slice(1).join(', '))}
          </p>
        ) : (
          <p>
            {whole && before && <span className={styles.around}>{inline(before)} </span>}
            {inline(text)}
            {whole && after && <span className={styles.around}> {inline(after)}</span>}
          </p>
        )}
      </blockquote>
      <figcaption>
        {t('contract.place', { section, title, line })}
        {more && (
          <Button look="quiet" aria-expanded={whole} onClick={() => setWhole(!whole)}>
            {t(whole ? 'contract.less' : 'contract.whole')}
          </Button>
        )}
      </figcaption>
    </figure>
  )
}

/** Real lines of a real file. The numbers stay out of a copied selection. */
export function Excerpt({ source, whole = false }: { source: Source; whole?: boolean }) {
  const t = useT(rules)
  const [open, setOpen] = useState(false)
  const lines = useMemo(() => highlight(source.text, source.file), [source])
  const { file, symbol, start, end } = source
  const long = !whole && lines.length > LONG
  const shown = long && !open ? lines.slice(0, FIRST) : lines
  return (
    <figure className={styles.excerpt}>
      <figcaption>
        <strong className="mono">{symbol}</strong>
        <span className={styles.file}>
          {file}, <span className="nowrap">{start === end ? t('excerpt.line', { start }) : t('excerpt.lines', { start, end })}</span>
        </span>
      </figcaption>
      <pre className={styles.code} style={{ '--digits': String(end).length } as React.CSSProperties}>
        <code>
          {shown.map(({ pieces, indent }, index) => (
            <span key={index} className={styles.line} data-line={start + index} style={{ '--indent': Math.min(indent, DEEPEST) } as React.CSSProperties}>
              {pieces.map(({ kind, text }, at) => (kind === 'plain' ? text : <span key={at} className={styles[kind]}>{text}</span>))}
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
      {long && (
        <Button look="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('excerpt.less', { count: FIRST }) : t('excerpt.all', { count: lines.length })}
        </Button>
      )}
    </figure>
  )
}

function Pane({ engine, body, area, whole }: { engine: Engine; body: RuleBody; area: RuleArea; whole?: boolean }) {
  const t = useT(rules)
  const language = useLanguage()
  const keys = body.code[engine]
  const note = body.notes[language]?.[engine]
  return (
    <section className={styles.pane} aria-label={t(`engine.${engine}.long`)}>
      <header className={styles.paneHead}>
        <h2>{t(`engine.${engine}.long`)}</h2>
        {engine === 'rpg' ? <StatusWord code="EVIDENCE_PENDING" word={t('engine.rpg.status')} /> : <ProvenanceTag mode={engine === 'java' ? 'REFERENCE' : 'SIMULATION'} />}
        <p className={styles.quiet}>{t(`engine.${engine}.about`)}</p>
        {note && <p className={styles.prose}>{note}</p>}
      </header>
      {keys.length === 0 && !note && <p className={cx(styles.quiet, styles.none)}>{t('engine.none')}</p>}
      {keys.map((key) => {
        const source = area.sources[key]
        return source && <Excerpt key={key} source={source} whole={whole} />
      })}
    </section>
  )
}

/** The rule in the contract, then the same rule in the three engines, RPG first. */
export function DeveloperView({ body, area }: { body: RuleBody; area: RuleArea }) {
  const t = useT(rules)
  const wide = useMedia(COMPARE)
  const [engine, setEngine] = useState<Engine>('rpg')
  return (
    <>
      <Section title={t('contract')} note={t('contract.note')}>
        {body.spec.map((passage) => (
          <SpecPassage key={`${passage.line} ${passage.text}`} passage={passage} />
        ))}
      </Section>
      {wide ? (
        <div className={styles.compare}>
          <Pane engine="rpg" body={body} area={area} whole />
          <div className={styles.beside}>
            <Pane engine="java" body={body} area={area} />
            <Pane engine="ts" body={body} area={area} />
          </div>
        </div>
      ) : (
        <Tabs label={t('engine')} tabs={ENGINES.map((id) => ({ id, label: t(`engine.${id}`) }))} selected={engine} onSelect={setEngine}>
          <div className={styles.single}>
            <Pane engine={engine} body={body} area={area} />
          </div>
        </Tabs>
      )}
    </>
  )
}
