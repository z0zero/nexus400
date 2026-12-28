import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { formatDecimal } from '@/lib/money'
import type { Column } from '../LedgerTable'
import { ChartFigure, ChartTable } from './DataTable'
import { axisAround, axisFromZero } from './series'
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
  /** Shorter text for the axis, for example a date without its year. */
  ticks?: readonly string[]
  series: readonly Series[]
  /** Unit in the axis title, for example 'IDR million'. */
  unit: string
  /** For prices: the axis starts near the lowest value instead of at zero. */
  around?: boolean
  /** The page already shows the same values in a table of its own. */
  tabled?: boolean
}

const FIRST_WIDTH = 720
const HEIGHT = 200
const LEFT = 48
/** Average width of a character of the axis text. */
const CHARACTER = 6.6
const BOTTOM = 28

const axisText = (value: number) => formatDecimal(value.toFixed(value < 10 && value % 1 ? 1 : 0), 0)

/** Charts are drawn at their real width, so text keeps its size and lines stay sharp on every screen. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(FIRST_WIDTH)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(200, Math.round(entry.contentRect.width))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

interface Scale {
  x: (index: number) => number
  y: (value: number) => number
  band: number
}

function PlotFrame({ label, categories, ticks = categories, categoryHeader, series, unit, around, tabled, draw }: PlotProps & { draw: (scale: Scale) => ReactNode }) {
  const [plot, width] = useWidth()
  const last = categories.length - 1
  const [pointed, setPointed] = useState<number>()
  const at = Math.min(pointed ?? last, last)
  const values = series.flatMap((one) => one.values)
  const { low, high, ticks: marks } = around ? axisAround(values) : axisFromZero(values)
  const band = (width - LEFT) / Math.max(categories.length, 1)
  const x = (index: number) => LEFT + band * (index + 0.5)
  const y = (value: number) => 8 + (HEIGHT - BOTTOM - 8) * (1 - (value - low) / (high - low))
  const columns: Column<number>[] = [{ id: 'category', header: categoryHeader, cell: (index) => categories[index] }, ...series.map((one): Column<number> => ({ id: one.id, header: one.label, align: 'end', cell: (index) => one.texts[index] }))]
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    setPointed(Math.min(last, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * categories.length))))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const target = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: last }[event.key]
    if (target === undefined) return
    event.preventDefault()
    setPointed(Math.min(last, Math.max(0, target)))
  }
  // Labels are thinned from the newest backwards, so the last one always stands.
  const every = Math.ceil((Math.max(...ticks.map(({ length }) => length)) * CHARACTER + 12) / band)
  return (
    <ChartFigure label={`${label}, ${unit}`}>
      <ul className={styles.legend} aria-hidden="true">
        <li className={styles.reading}>{categories[at]}</li>
        {series.map((one) => (
          <li key={one.id}>
            <span className={styles.swatch} style={{ background: one.colour }} />
            {one.label} <strong>{one.texts[at]}</strong>
          </li>
        ))}
      </ul>
      <div className={styles.plot} ref={plot}>
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`${label}, ${unit}`}>
          {marks.map((mark) => (
            <g key={mark}>
              {mark > low && <line className={styles.grid} x1={LEFT} x2={width} y1={y(mark)} y2={y(mark)} />}
              <text className={styles.tick} x={LEFT - 10} y={y(mark) + 4} textAnchor="end">
                {axisText(mark)}
              </text>
            </g>
          ))}
          {pointed !== undefined && <line className={styles.cross} x1={x(at)} x2={x(at)} y1={8} y2={y(low)} />}
          {draw({ x, y, band })}
          <line className={styles.axis} x1={LEFT} x2={width} y1={y(low)} y2={y(low)} />
          {ticks.map((tick, index) =>
            (last - index) % every === 0 ? (
              <text key={categories[index]} className={styles.tick} x={x(index)} y={HEIGHT - 8} textAnchor="middle">
                {tick}
              </text>
            ) : null,
          )}
        </svg>
        <div
          className={styles.hit}
          style={{ left: LEFT, height: HEIGHT - BOTTOM }}
          tabIndex={0}
          role="slider"
          aria-label={label}
          aria-valuemin={1}
          aria-valuemax={categories.length}
          aria-valuenow={at + 1}
          aria-valuetext={`${categories[at]}: ${series.map((one) => `${one.label} ${one.texts[at]}`).join(', ')}`}
          onPointerDown={onPointerMove}
          onPointerMove={onPointerMove}
          onPointerLeave={(event) => event.pointerType === 'mouse' && setPointed(undefined)}
          onKeyDown={onKeyDown}
        />
      </div>
      {!tabled && <ChartTable caption={label} columns={columns} rows={categories.map((_, index) => index)} rowKey={(index) => categories[index]!} />}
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
