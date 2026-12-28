import { useT } from '@/i18n/core'
import { common } from '@/i18n/common.id'
import { digitsOnly } from '@/lib/format'
import { formatDecimal, formatMoney, fromMinor, toMinor, type Decimal } from '@/lib/money'
import { errorId, TextInput } from './Field'
import entries from './Entries.module.css'

export const RUPIAH_NOTES = [100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100] as const

export type Pieces = Readonly<Record<number, string>>

export const countedAmount = (pieces: Pieces): Decimal => fromMinor(RUPIAH_NOTES.reduce((sum, note) => sum + BigInt(note) * 100n * BigInt(digitsOnly(pieces[note] ?? '') || '0'), 0n))

interface DenominationCountProps {
  id: string
  pieces: Pieces
  onChange: (pieces: Pieces) => void
  /** Cash the system expects. The difference is shown as counted minus expected. */
  expected?: Decimal
  readOnly?: boolean
  /** Marks the count as wrong. The page explains why in the element with the id `${id}-error`. */
  invalid?: boolean
  /** Note whose twin in the other interface has the keyboard. */
  twin?: number
  onFocus?: (note: number) => void
}

export function DenominationCount({ id, pieces, onChange, expected, readOnly, invalid, twin, onFocus }: DenominationCountProps) {
  const t = useT(common)
  const counted = countedAmount(pieces)
  return (
    <table className={entries.entries}>
      <thead>
        <tr>
          <th scope="col">{t('denomination.note')}</th>
          <th scope="col" className={entries.end}>
            {t('denomination.count')}
          </th>
          <th scope="col" className={entries.end}>
            {t('denomination.amount')}, IDR
          </th>
        </tr>
      </thead>
      <tbody>
        {RUPIAH_NOTES.map((note) => (
          <tr key={note}>
            <th scope="row">
              <label htmlFor={`${id}-${note}`}>{formatDecimal(String(note), 0)}</label>
            </th>
            <td className={entries.end}>
              <TextInput id={`${id}-${note}`} numeric inputMode="numeric" readOnly={readOnly} invalid={invalid} aria-describedby={invalid ? errorId(id) : undefined} twin={twin === note} value={pieces[note] ?? ''} onFocus={onFocus && (() => onFocus(note))} onChange={(event) => onChange({ ...pieces, [note]: digitsOnly(event.target.value).slice(0, 7) })} />
            </td>
            <td className={entries.end}>{formatMoney(countedAmount({ [note]: pieces[note] ?? '' }), 'IDR')}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{t('denomination.counted')}</th>
          <td colSpan={2} className={entries.end}>
            {formatMoney(counted, 'IDR')}
          </td>
        </tr>
        {expected !== undefined && (
          <>
            <tr>
              <th scope="row">{t('denomination.expected')}</th>
              <td colSpan={2} className={entries.end}>
                {formatMoney(expected, 'IDR')}
              </td>
            </tr>
            <tr className={entries.difference}>
              <th scope="row">{t('difference')}</th>
              <td colSpan={2} className={entries.end}>
                {formatMoney(fromMinor(toMinor(counted) - toMinor(expected)), 'IDR')}
              </td>
            </tr>
          </>
        )}
      </tfoot>
    </table>
  )
}
