import { screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { SimulationEngine } from '@/engine'
import { batchStepNames } from '@/engine/batch/run'
import { cycleOf, lastBeforeStart, STEPS, type BatchKind, type BatchRun } from '@/pages/batch/cycle'
import { openApp } from '../support/app'
import { alterBalance, closeDays, must } from '../support/history'

const day = (businessDate: string, state: string, kind: BatchKind, required = businessDate) =>
  ({ businessDate, state, nextBusinessDate: '', isMonthEnd: false, isYearEnd: false, requiredBatch: { kind, businessDate: required } }) as Parameters<typeof cycleOf>[0]
const run = (kind: BatchKind, businessDate: string, status: string) => ({ kind, businessDate, status }) as BatchRun
const seen = (stops: ReturnType<typeof cycleOf>) => stops.map(({ kind, businessDate, state }) => `${kind} ${businessDate} ${state}`)

it('lists the steps the engine runs', () => {
  for (const kind of ['EOD', 'EOM', 'EOY', 'SOD'] as const) expect(STEPS[kind]).toEqual(batchStepNames(kind))
})

it('orders the batches of a month end and names the date of every one', () => {
  expect(seen(cycleOf(day('2026-01-30', 'OPEN', 'EOD'), []))).toEqual(['EOD 2026-01-30 NEXT', 'EOM 2026-01-30 WAITING', 'EOY 2026-12-31 NOT_DUE', 'SOD 2026-02-02 WAITING'])
  const closed = cycleOf(day('2026-01-30', 'CLOSED', 'EOM'), [run('EOD', '2026-01-30', 'COMPLETED')])
  expect(seen(closed)).toEqual(['EOD 2026-01-30 DONE', 'EOM 2026-01-30 NEXT', 'EOY 2026-12-31 NOT_DUE', 'SOD 2026-02-02 WAITING'])
  expect(lastBeforeStart(closed)).toBe('EOM')
  expect(lastBeforeStart(cycleOf(day('2026-02-02', 'OPEN', 'EOD'), []))).toBe('EOD')
  expect(lastBeforeStart(cycleOf(day('2026-12-31', 'OPEN', 'EOD'), []))).toBe('EOY')
})

it('keeps the closed date in view when a start of day stops after it moved the date', () => {
  const runs = [run('SOD', '2026-02-03', 'FAILED'), run('EOD', '2026-02-02', 'COMPLETED')]
  expect(seen(cycleOf(day('2026-02-03', 'OPENING', 'SOD'), runs))).toEqual(['EOD 2026-02-02 DONE', 'EOM 2026-02-27 NOT_DUE', 'EOY 2026-12-31 NOT_DUE', 'SOD 2026-02-03 STOPPED'])
})

it('resumes a stopped end of day under the same run and posts nothing twice', async () => {
  const client = createSimClient()
  await must(client, 'TILL_CLOSE', { countedAmount: '100000000.00' })
  client.demo!.actAs('OPER01')
  const { user } = openApp('/batch', client)
  await user.click(await screen.findByRole('button', { name: 'Run end of day' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.selectOptions(dialog.getByLabelText('Practise a stop'), 'TD_ACCRUAL')
  await user.click(dialog.getByRole('button', { name: 'Run end of day' }))

  await waitFor(() => expect(window.location.hash).toBe('#/batch/BR1'))
  expect(await screen.findByRole('group', { name: 'Stopped at Accrue deposit interest' })).toBeInTheDocument()
  const rowOf = (name: string) => screen.getByRole('row', { name: new RegExp(name) })
  // Fifteen accounts have a balance: seven journals, one per branch and currency (001 has four, 002 two, 003 one).
  expect(rowOf('Accrue savings interest')).toHaveTextContent('15 accounts accrued7')
  expect(rowOf('Accrue deposit interest')).toHaveTextContent('Failed, restarts here')

  await user.click(screen.getByRole('button', { name: 'Restart end of day' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restart end of day' }))
  await waitFor(() => expect(rowOf('Close the day')).toHaveTextContent('Day closed'))
  expect(window.location.hash).toBe('#/batch/BR1')
  // The completed step kept its single attempt, the failed one needed two.
  expect(rowOf('Accrue savings interest')).toHaveTextContent('15 accounts accrued71')
  expect(rowOf('Accrue deposit interest')).toHaveTextContent('1 deposit accrued12')
  await waitFor(() => expect(rowOf('Reconcile the books')).toHaveTextContent('All 8 checks pass'))
  expect(screen.getByRole('button', { name: 'Continue with end of month' })).toBeInTheDocument()
})

it('names the open till and changes nothing', async () => {
  const client = createSimClient()
  client.demo!.actAs('OPER01')
  const { user } = openApp('/batch', client)
  await user.click(await screen.findByRole('button', { name: 'Run end of day' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Run end of day' }))
  expect(await screen.findByText(/These tills have to be closed first: Arif Setiadi \(TELLER01\)/)).toBeInTheDocument()
  expect((await client.read('batch/runs', {})).total).toBe(0)
  expect((await client.read('system/business-day', {})).state).toBe('OPEN')
})

it('lets an auditor read and explains who runs a batch', async () => {
  const client = createSimClient()
  client.demo!.actAs('AUDITOR01')
  openApp('/batch', client)
  expect(await screen.findByText(/Only an operator can run a batch/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Run end of day/ })).not.toBeInTheDocument()
})

it('says what the reconciliation of each batch found, not only that it ran', async () => {
  const client = createSimClient(alterBalance(SimulationEngine.fromCoreSeed(), '001400000005', '1000001.00'))
  await closeDays(client, 1)
  client.demo!.actAs('AUDITOR01')
  // One date, two batches: the end of month has a reconciliation of its own.
  for (const runId of ['BR1', 'BR2']) {
    const { unmount } = openApp(`/batch/${runId}`, client)
    expect(await screen.findByText('1 of 8 checks differs, see reconciliation')).toBeInTheDocument()
    unmount()
  }
})
