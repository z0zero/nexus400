import { useState } from 'react'
import type { ScenarioStep } from '@/engine'
import { batch } from '@/i18n/batch.id'
import { useLanguage, useT } from '@/i18n/core'
import { parity } from '@/i18n/parity.id'
import { useNames } from '@/i18n/useNames'
import { formatAccountNo, formatDate } from '@/lib/format'
import { useQueryState } from '@/lib/router'
import { NARROW, useMedia } from '@/lib/useMedia'
import { cx } from '@/ui/cx'
import { Dialog } from '@/ui/Dialog'
import { Facts } from '@/ui/Facts'
import { Pagination } from '@/ui/Pagination'
import { Pick } from '@/ui/Pick'
import { EmptyState } from '@/ui/States'
import { StatusWord } from '@/ui/StatusWord'
import { Tabs } from '@/ui/Tabs'
import type { Outcome } from './compare'
import { PARTS, rowsOf, type Part, type Row, type Value } from './document'
import styles from './Parity.module.css'
import { ValueText } from './values'

const SIZE = 60

/** What the scenario sent. The catalogue names of the fields are the same for every engine. */
function StepDialog({ step, onClose }: { step: ScenarioStep; onClose: () => void }) {
  const t = useT(parity)
  const name = useNames()
  return (
    <Dialog title={name('op', step.operation)} onClose={onClose}>
      <Facts
        items={[
          { label: t('step.user'), value: <span className="mono">{step.actor}</span> },
          { label: t('step.channel'), value: name('channel', step.channel) },
          { label: t('step.key'), value: step.requestKey === null ? t('step.key.none') : <span className={styles.digest}>{step.requestKey}</span> },
          step.repeat !== undefined && { label: t('step.repeat'), value: t('step.repeat.value', { count: step.repeat }) },
          step.fault !== undefined && { label: t('step.fault'), value: <span className={styles.digest}>{step.fault}</span> },
          { label: t('step.sent'), value: <pre className={styles.payload}>{JSON.stringify(step.payload, null, 2)}</pre>, wide: true },
        ]}
      />
    </Dialog>
  )
}

/** What a row is about, in the words of the bank. */
function Subject({ row, steps, onStep }: { row: Row; steps: readonly ScenarioStep[]; onStep: (step: ScenarioStep) => void }) {
  const t = useT(parity)
  const batchWord = useT(batch)
  const name = useNames()
  const { kind, id } = row.subject
  const at = steps.findIndex((step) => step.id === id)
  const step = steps[at]
  if (kind === 'step' && step)
    return (
      <>
        <Pick onClick={() => onStep(step)}>
          {at + 1}. {name('op', step.operation)}
        </Pick>
        <span className={styles.detail}>
          <span className="mono">{step.actor}</span>, {name('channel', step.channel)}
        </span>
      </>
    )
  const place = row.place && [name('branch', row.place.branch), row.place.currency].filter(Boolean).join(', ')
  if (kind === 'gl')
    return (
      <>
        {name('gl', id)} <span className="mono">{id}</span>
        <span className={styles.detail}>{place}</span>
      </>
    )
  if (kind === 'account')
    return row.group && row.field !== 'line' ? (
      t(`field.${row.field}` as 'field.status')
    ) : (
      <>
        <span className="mono">{formatAccountNo(id)}</span>
        {row.field !== 'ledger' && <span className={styles.detail}>{row.field === 'line' ? place : t(`field.${row.field}` as 'field.status')}</span>}
      </>
    )
  if (kind === 'journal') return t(`field.${row.field}` as 'field.narrative')
  if (kind === 'batch') return row.field === 'status' || row.field === 'attempts' ? t(`field.${row.field}`) : batchWord(`step.${row.field}` as 'step.PRECHECK')
  return kind === 'day' ? t(`day.${row.field}` as 'day.state') : t(`open.${id}` as 'open.tills')
}

/** The heading of a group: the head of a journal, the deposit or loan, or the batch run. */
function useGroup(): (group: string) => string {
  const t = useT(parity)
  const name = useNames()
  const language = useLanguage()
  return (group) => {
    const [first = '', second = '', date = '', branch = '', reversed = ''] = group.split('|')
    if (first === 'deposit' || first === 'loan') return t(`group.${first}`, { account: formatAccountNo(second) })
    if (first === 'batch') return t('group.batch', { name: name('batch', second), date: formatDate(date, language) })
    const head = t('journal.group', { label: first, name: name('txn', second), date: formatDate(date, language), branch: name('branch', branch) })
    return reversed ? `${head}, ${t('journal.reverses', { label: reversed })}` : head
  }
}

function Shown({ value, differs }: { value: Value | undefined; differs?: boolean }) {
  const t = useT(parity)
  const text = value ? <ValueText value={value} /> : <span className={styles.absent}>{t('absent')}</span>
  if (!differs) return text
  return (
    <>
      <strong>{text}</strong>
      <span className={styles.mark}>
        <StatusWord code="FAIL" word={t('differs')} />
      </span>
    </>
  )
}

interface RowsProps {
  part: Part
  rows: readonly Row[]
  steps: readonly ScenarioStep[]
  compared: boolean
}

function Rows({ part, rows, steps, compared }: RowsProps) {
  const t = useT(parity)
  const narrow = useMedia(NARROW)
  const groupName = useGroup()
  const [step, setStep] = useState<ScenarioStep>()
  const money = part === 'journals' || part === 'balances' || part === 'ledger'
  const starts = (index: number) => rows[index]!.group !== undefined && rows[index]!.group !== rows[index - 1]?.group
  const dialog = step && <StepDialog step={step} onClose={() => setStep(undefined)} />
  if (narrow)
    return (
      <>
        {compared && <p className={styles.single}>{t('single')}</p>}
        <ul className={styles.rows} aria-label={t(`part.${part}`)}>
          {rows.map((row, index) => (
            <li key={row.key}>
              {starts(index) && <p className={styles.group}>{groupName(row.group!)}</p>}
              <div className={cx(styles.narrowRow, row.differs && styles.differs)}>
                <div>
                  <Subject row={row} steps={steps} onStep={setStep} />
                </div>
                {compared && !row.differs ? (
                  <div className={cx(money && styles.right)}>
                    <Shown value={row.expected} />
                  </div>
                ) : (
                  <dl className={styles.both}>
                    <dt>{t('expected')}</dt>
                    <dd>
                      <Shown value={row.expected} />
                    </dd>
                    {compared && (
                      <>
                        <dt>{t('actual')}</dt>
                        <dd>
                          <Shown value={row.actual} differs />
                        </dd>
                      </>
                    )}
                  </dl>
                )}
              </div>
            </li>
          ))}
        </ul>
        {dialog}
      </>
    )
  const end = cx(money && styles.right)
  return (
    <>
      <table className={styles.compared}>
        <caption className="visually-hidden">{t(`part.${part}`)}</caption>
        <thead>
          <tr>
            <th scope="col">{t('item')}</th>
            <th scope="col" className={end}>
              {t('expected')}
            </th>
            {compared && (
              <th scope="col" className={end}>
                {t('actual')}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.flatMap((row, index) => [
            starts(index) && (
              <tr key={`${row.key} group`} className={styles.group}>
                <th scope="rowgroup" colSpan={compared ? 3 : 2}>
                  {groupName(row.group!)}
                </th>
              </tr>
            ),
            <tr key={row.key} className={cx(row.differs && styles.differs)}>
              <th scope="row">
                <Subject row={row} steps={steps} onStep={setStep} />
              </th>
              <td className={end}>
                <Shown value={row.expected} />
              </td>
              {compared && (
                <td className={end}>
                  <Shown value={row.actual} differs={row.differs} />
                </td>
              )}
            </tr>,
          ])}
        </tbody>
      </table>
      {dialog}
    </>
  )
}

const EMPTY: Readonly<Record<Part, 'journals' | 'products' | 'batches' | 'other'>> = { steps: 'other', journals: 'journals', balances: 'other', ledger: 'other', products: 'products', batches: 'batches', open: 'other' }

/** The normalised document, part by part, with what is expected beside what an engine gave. */
export function Comparison({ expected, actual, steps }: { expected: Outcome; actual: Outcome | undefined; steps: readonly ScenarioStep[] }) {
  const t = useT(parity)
  const [query, update] = useQueryState()
  const all = PARTS.map((id) => ({ id, rows: rowsOf(id, expected, actual) }))
  const { id: part, rows } = all.find(({ id }) => id === query.part) ?? all[0]!
  const page = /^\d+$/.test(query.page ?? '') ? Number(query.page) : 0
  const label = (id: Part, differ: number) => (differ > 0 ? t('part.differs', { name: t(`part.${id}`), count: differ }) : t(`part.${id}`))
  return (
    <Tabs label={t('document')} tabs={all.map(({ id, rows: own }) => ({ id, label: label(id, own.filter(({ differs }) => differs).length) }))} selected={part} onSelect={(id) => update({ part: id === 'steps' ? undefined : id, page: undefined })}>
      {rows.length === 0 ? (
        <EmptyState title={t('part.empty')}>{t(`part.empty.${EMPTY[part]}`)}</EmptyState>
      ) : (
        <>
          <Rows part={part} rows={rows.slice(page * SIZE, (page + 1) * SIZE)} steps={steps} compared={actual !== undefined} />
          <Pagination page={page} size={SIZE} total={rows.length} onPage={(next) => update({ page: next > 0 ? String(next) : undefined })} />
        </>
      )}
    </Tabs>
  )
}
