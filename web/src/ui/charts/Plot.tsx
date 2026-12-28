import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { formatDecimal } from '@/lib/money'
import type { Column } from '../LedgerTable'
import { ChartFigure, ChartTable } from './DataTable'
import { niceMaximum } from './series'
import styles from './chart.module.css'

export interface Series {
  id: string
  label: string
  colour: string
  /** One value per category. Plotted as numbers; the table prints `texts`. */
  values: readonly number[]
  texts: readonly string[]
}

interface PlotProps {
  label: string
  categories: readonly string[]
  categoryHeader: string
  series: readonly Series[]
  /** Unit in the axis title, for example 'IDR million'. */
  unit: string
}

const WIDTH = 720
const HEIGHT = 220
const LEFT = 64
const BOTTOM = 28

const axisText = (value: number) => formatDecimal(value.toFixed(value < 10 && value % 1 ? 1 : 0), 0)

function PlotFrame({ label, categories, categoryHeader, series, unit, draw }: PlotProps & { draw: (scale: { x: (index: number) => number; y: (value: number) => number; band: number }) => ReactNode }) {
  const [at, setAt] = useState<number>()
  const top = niceMaximum(Math.max(...series.flatMap(({ values }) => values), 0))
  const band = (WIDTH - LEFT) / Math.max(categories.length, 1)
  const x = (index: number) => LEFT + band * (index + 0.5)
  const y = (value: number) => 8 + (HEIGHT - BOTTOM - 8) * (1 - value / top)
  const columns: Column<number>[] = [{ id: 'category', header: categoryHeader, cell: (index) => categories[index] }, ...series.map((one): Column<number> => ({ id: one.id, header: one.label, align: 'end', cell: (index) => one.texts[index] }))]
  const onPointerMove = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    setAt(Math.min(categories.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * categories.length))))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    setAt((current) => Math.min(categories.length - 1, Math.max(0, (current ?? -1) + step)))
  }
  const every = Math.ceil(categories.length / 8)
  return (
    <ChartFigure label={`${label}, ${unit}`}>
      {series.length > 1 && (
        <ul className={styles.legend}>
          {series.map(({ id, label: name, colour }) => (
            <li key={id}>
              <span className={styles.swatch} style={{ background: colour }} aria-hidden="true" />
              {name}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.plot}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${label}, ${unit}`}>
          {[0.5, 1].map((part) => (
            <g key={part}>
              <line className={styles.grid} x1={LEFT} x2={WIDTH} y1={y(top * part)} y2={y(top * part)} />
              <text className={styles.tick} x={LEFT - 10} y={y(top * part) + 4} textAnchor="end">
                {axisText(top * part)}
              </text>
            </g>
          ))}
          <text className={styles.tick} x={LEFT - 10} y={y(0) + 4} textAnchor="end">
            0
          </text>
          {at !== undefined && <line className={styles.cross} x1={x(at)} x2={x(at)} y1={8} y2={y(0)} />}
          {draw({ x, y, band })}
          <line className={styles.axis} x1={LEFT} x2={WIDTH} y1={y(0)} y2={y(0)} />
          {categories.map((category, index) =>
            index % every === 0 ? (
              <text key={category} className={styles.tick} x={x(index)} y={HEIGHT - 8} textAnchor="middle">
                {category}
              </text>
            ) : null,
          )}
          <rect className={styles.hit} x={LEFT} y={0} width={WIDTH - LEFT} height={HEIGHT - BOTTOM} tabIndex={0} role="application" aria-label={at === undefined ? label : `${categories[at]}: ${series.map((one) => `${one.label} ${one.texts[at]}`).join(', ')}`} onPointerMove={onPointerMove} onPointerLeave={() => setAt(undefined)} onBlur={() => setAt(undefined)} onKeyDown={onKeyDown} />
        </svg>
        {at !== undefined && (
          <div className={styles.tip} style={{ left: `${Math.min(86, Math.max(14, (x(at) / WIDTH) * 100))}%` }} aria-hidden="true">
            {series.map((one) => (
              <div key={one.id}>
                <strong>{one.texts[at]}</strong>
                <span className={styles.tipRow}>
                  <span className={styles.key} style={{ background: one.colour }} />
                  {one.label}, {categories[at]}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <ChartTable caption={label} columns={columns} rows={categories.map((_, index) => index)} rowKey={(index) => categories[index]!} />
    </ChartFigure>
  )
}

export function LineSeries(props: PlotProps) {
  return (
    <PlotFrame
      {...props}
      draw={({ x, y }) =>
        props.series.map(({ id, colour, values }) => (
          <g key={id}>
            <polyline points={values.map((value, index) => `${x(index)},${y(value)}`).join(' ')} fill="none" stroke={colour} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={x(values.length - 1)} cy={y(values.at(-1) ?? 0)} r="4" fill={colour} stroke="var(--sheet)" strokeWidth="2" />
          </g>
        ))
      }
    />
  )
}

/** Bars start at one baseline and have a rounded data end. Several series stand side by side with a two pixel gap. */
export function Bars(props: PlotProps) {
  const count = props.series.length
  return (
    <PlotFrame
      {...props}
      draw={({ x, y, band }) => {
        const width = Math.min(24, (band * 0.7) / count - 2)
        return props.series.map(({ id, colour, values }, position) =>
          values.map((value, index) => {
            const left = x(index) - (count * (width + 2)) / 2 + position * (width + 2)
            const height = y(0) - y(value)
            const radius = Math.min(4, height)
            return height > 0 ? <path key={`${id}-${index}`} fill={colour} d={`M${left} ${y(0)}v${-(height - radius)}q0 ${-radius} ${radius} ${-radius}h${width - 2 * radius}q${radius} 0 ${radius} ${radius}v${height - radius}z`} /> : null
          }),
        )
      }}
    />
  )
}
