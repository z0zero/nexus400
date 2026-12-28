import type { MouseEvent } from 'react'
import { architecture } from '@/i18n/architecture.id'
import { useT } from '@/i18n/core'
import { href } from '@/lib/router'
import { cx } from '@/ui/cx'
import { EDGES, PARTS, type EdgeId, type PartId } from './parts'
import styles from './Architecture.module.css'

/** Left edge, top edge and width of every box, in the units of the drawing. */
const HIGH = 76
const PLACES: Readonly<Record<PartId, readonly [x: number, y: number, width: number]>> = {
  web: [16, 12, 720],
  screens: [820, 12, 300],
  api: [400, 148, 560],
  ts: [32, 322, 320],
  java: [416, 322, 320],
  rpg: [800, 322, 320],
  tab: [32, 474, 320],
  pg: [416, 474, 320],
  db2: [800, 474, 320],
  contract: [72, 270, 352],
  oracle: [456, 270, 352],
}
/** The contract lies under all three engines, so it is a band and its two parts are lines of text on it. */
const BAND = { x: 0, y: 260, width: 1136, height: 154 }
const isBand = (id: PartId) => id === 'contract' || id === 'oracle'

/** Where each connection runs down. All keep to the left edge of their column, so the contract has room between them. */
const LINES: Readonly<Record<EdgeId, readonly [x: number, from: number, to: number]>> = {
  'web-ts': [56, 88, 322],
  'web-api': [440, 88, 148],
  'api-java': [440, 224, 322],
  'api-rpg': [824, 224, 322],
  'screens-rpg': [1088, 88, 322],
  'ts-tab': [56, 398, 474],
  'java-pg': [440, 398, 474],
  'rpg-db2': [824, 398, 474],
}
/** Text height of a connection, clear of the boxes and of the band it crosses. */
const WORDS: Readonly<Record<EdgeId, number>> = { 'web-ts': 190, 'web-api': 123, 'api-java': 248, 'api-rpg': 248, 'screens-rpg': 123, 'ts-tab': 449, 'java-pg': 449, 'rpg-db2': 449 }

function Box({ id, selected, onSelect }: { id: PartId; selected: boolean; onSelect: (id: PartId) => void }) {
  const t = useT(architecture)
  const [x, y, width] = PLACES[id]
  const { mode } = PARTS[id]
  const choose = (event: MouseEvent) => {
    event.preventDefault() // the address changes without a new page in the history
    onSelect(id)
  }
  const band = isBand(id)
  return (
    <a className={cx(styles.box, band && styles.onBand, selected && styles.selected)} href={href(`/architecture?part=${id}`)} onClick={choose} aria-current={selected || undefined}>
      <rect x={x} y={y} width={width} height={band ? 40 : HIGH} />
      <text x={x + (band ? 8 : 16)} y={band ? y + 26 : y + 32}>
        <tspan className={styles.name}>{t(`part.${id}`)}</tspan>
        <tspan className={styles.under} {...(band ? { dx: 12 } : { x: x + 16, y: y + 56 })}>
          {t(`part.${id}.sub`)}
        </tspan>
      </text>
      {mode === 'PENDING' && <rect className={styles.waiting} x={x + 4} y={y + 4} width={width - 8} height={HIGH - 8} />}
    </a>
  )
}

/** The three engines on one contract. Every box is a link that shows its part below; the same content stands in words beneath. */
export function Diagram({ part, onSelect, describedBy }: { part: PartId; onSelect: (id: PartId) => void; describedBy: string }) {
  const t = useT(architecture)
  const box = (id: PartId) => <Box key={id} id={id} selected={part === id} onSelect={onSelect} />
  return (
    <svg className={styles.diagram} viewBox="0 0 1136 562" role="group" aria-label={t('diagram')} aria-describedby={describedBy}>
      <rect className={styles.band} {...BAND} />
      {(Object.keys(LINES) as EdgeId[]).map((id) => {
        const [x, from, to] = LINES[id]
        const native = PARTS[EDGES[id][1]].mode === 'PENDING'
        return (
          <g key={id} className={cx(styles.edge, native && styles.dashed)} aria-hidden="true">
            <path d={`M${x} ${from}V${to - 2}M${x - 5} ${to - 9}l5 7 5 -7`} />
            <text x={id === 'screens-rpg' ? x - 12 : x + 12} y={WORDS[id]} textAnchor={id === 'screens-rpg' ? 'end' : undefined}>
              {t(`edge.${id}`)}
            </text>
          </g>
        )
      })}
      {(['web', 'screens', 'api', 'contract', 'oracle', 'ts', 'java', 'rpg', 'tab', 'pg', 'db2'] as const).map(box)}
    </svg>
  )
}
