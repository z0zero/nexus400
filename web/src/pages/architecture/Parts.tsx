import { useId, useState } from 'react'
import { architecture } from '@/i18n/architecture.id'
import { useT } from '@/i18n/core'
import { useQueryState } from '@/lib/router'
import { useMedia } from '@/lib/useMedia'
import { ProvenanceTag } from '@/ui/ProvenanceTag'
import { Section } from '@/ui/Sheet'
import { StatusWord } from '@/ui/StatusWord'
import { Tabs } from '@/ui/Tabs'
import styles from './Architecture.module.css'
import { Reasons } from './DecisionLink'
import { Diagram } from './Diagram'
import { EDGES, isPart, PARTS, PATHS, type EdgeId, type PartId } from './parts'

/** The drawing keeps its text at a readable size from this window width on. */
const DRAWN = '(min-width: 1280px)'

/** Which engine a part belongs to. RPG and Db2 for i say that their first native run is still to come. */
function Mode({ id }: { id: PartId }) {
  const t = useT(architecture)
  const { mode } = PARTS[id]
  if (mode === undefined) return null
  return mode === 'PENDING' ? <StatusWord code="EVIDENCE_PENDING" word={t('pending')} /> : <ProvenanceTag mode={mode} />
}

function About({ id }: { id: PartId }) {
  const t = useT(architecture)
  return (
    <>
      <p className={styles.partHead}>
        <strong>{t(`part.${id}`)}</strong> <Mode id={id} />
      </p>
      <p className={styles.prose}>{t(`part.${id}.about`)}</p>
      <Reasons decisions={PARTS[id].decisions} rules={PARTS[id].rules} />
    </>
  )
}

function Words({ id }: { id: string }) {
  const t = useT(architecture)
  return (
    <details className={styles.words}>
      <summary>{t('diagram.words')}</summary>
      <ul id={id}>
        {(Object.keys(EDGES) as EdgeId[]).map((edge) => {
          const [from, to] = EDGES[edge]
          return <li key={edge}>{t('diagram.edge', { from: t(`part.${from}`), to: t(`part.${to}`), what: t(`edge.${edge}`) })}</li>
        })}
        <li>{t('diagram.contract')}</li>
      </ul>
    </details>
  )
}

/** The way of one command from the page to the data. A phone reads it downwards, engine by engine. */
function Path() {
  const t = useT(architecture)
  const [engine, setEngine] = useState<keyof typeof PATHS>('ts')
  const edges = PATHS[engine]
  return (
    <>
      <Tabs label={t('path')} tabs={(['ts', 'java', 'rpg'] as const).map((id) => ({ id, label: t(`path.${id}`) }))} selected={engine} onSelect={setEngine}>
        <ol className={styles.path}>
          <li>
            <About id="web" />
          </li>
          {edges.map((edge) => (
            <li key={edge}>
              <p className={styles.way}>{t(`edge.${edge}`)}</p>
              <About id={EDGES[edge][1]} />
            </li>
          ))}
        </ol>
        {engine === 'rpg' && (
          <>
            <h3 className={styles.common}>{t('path.second')}</h3>
            <ul className={styles.shared}>
              <li>
                <About id="screens" />
              </li>
            </ul>
          </>
        )}
      </Tabs>
      <h3 className={styles.common}>{t('path.common')}</h3>
      <ul className={styles.shared}>
        <li>
          <About id="contract" />
        </li>
        <li>
          <About id="oracle" />
        </li>
      </ul>
    </>
  )
}

export function Parts() {
  const t = useT(architecture)
  const drawn = useMedia(DRAWN)
  const words = useId()
  const [{ part: wanted }, setQuery] = useQueryState()
  const part: PartId = isPart(wanted) ? wanted : 'contract'
  if (!drawn)
    return (
      <Section title={t('path')} flush>
        <Path />
      </Section>
    )
  return (
    <section className={styles.parts} aria-label={t('parts')}>
      <Diagram part={part} onSelect={(next) => setQuery({ part: next })} describedBy={words} />
      <p className={styles.legend}>
        <span className={styles.sample} aria-hidden="true" /> {t('pending')}
      </p>
      <div className={styles.about} aria-live="polite">
        <About id={part} />
      </div>
      <Words id={words} />
    </section>
  )
}
