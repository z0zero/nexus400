import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { ALL, experimentOf, EXPERIMENT_IDS, type ExperimentId, type Observation } from '@/pages/lab/experiments'
import { openApp } from '../support/app'

const observe = (id: ExperimentId) => experimentOf(id)!.run()
const row = ({ rows }: Observation, measure: string, name?: string) => rows.find((entry) => entry.measure === measure && (!name || entry.name === name))!.values
const answers = ({ steps }: Observation) => steps.map(({ answer, symbol, replayed }) => [answer, symbol, replayed ? 'stored' : undefined].filter(Boolean).join(' '))

/** The core seed has 18 journals, the last is NX40018. */
describe('what the engine answers', () => {
  it('keeps every journal whole when the program stops after the debit', async () => {
    const seen = await observe('interruption')
    expect(answers(seen)).toEqual(['FAILED FAULT_INJECTED', 'POSTED'])
    // 12500000 - 1000000 and 7800000 + 1000000, only after the second attempt.
    expect(row(seen, 'balance', 'Dina Laras')).toEqual(['12500000.00', '12500000.00', '11500000.00'])
    expect(row(seen, 'balance', 'Raka Putra')).toEqual(['7800000.00', '7800000.00', '8800000.00'])
    expect(row(seen, 'journals')).toEqual(['18', '18', '19'])
    expect(seen.held).toBe(true)
  })

  it('has posted once although the reply was lost', async () => {
    const seen = await observe('lost-reply')
    expect(answers(seen)).toEqual(['UNKNOWN', 'POSTED stored', 'POSTED stored'])
    expect(seen.steps.map(({ reference }) => reference)).toEqual([undefined, 'NX40019', 'NX40019'])
    expect(row(seen, 'balance', 'Dina Laras')).toEqual(['12500000.00', '11500000.00', '11500000.00'])
    expect(row(seen, 'journals')).toEqual(['18', '19', '19'])
    expect(seen.held).toBe(true)
  })

  it('keeps the money of an unanswered order in clearing', async () => {
    const seen = await observe('unanswered')
    // 12500000 - 1000000 - 2500 fee.
    expect(row(seen, 'balance')).toEqual(['12500000.00', '11497500.00', '11497500.00'])
    expect(row(seen, 'clearing')).toEqual(['0.00', '1000000.00', '1000000.00'])
    expect(row(seen, 'doubt')).toEqual(['0', '1', '1'])
    expect(seen.held).toBe(true)
  })

  it('ends a restarted day like a day without a stop', async () => {
    const seen = await observe('restart')
    expect(answers(seen)).toEqual(['FAILED BATCH_STEP_FAILED', 'COMPLETED', 'COMPLETED'])
    // PRECHECK, APPROVAL_EXPIRY, STANDING_ORDERS and SAVINGS_ACCRUAL are done, the fifth step stops.
    expect(row(seen, 'steps')).toEqual(['0', '4', '10', '10'])
    // 12500000 * 1.50 % * 3 days / 365 = 1541.09, posted in whole rupiah.
    expect(row(seen, 'interest')).toEqual(['0.00', '1541.00', '1541.00', '1541.00'])
    expect(row(seen, 'journals').slice(2)).toEqual(['27', '27'])
    expect(seen.held).toBe(true)
  })

  it('posts one request once, however often it arrives', async () => {
    const seen = await observe('repeat')
    expect(answers(seen)).toEqual(['POSTED', 'POSTED stored'])
    expect(seen.steps[1]!.count).toBe(99)
    expect(row(seen, 'balance', 'Dina Laras')).toEqual(['12500000.00', '12400000.00'])
    expect(row(seen, 'balance', 'Raka Putra')).toEqual(['7800000.00', '7900000.00'])
    expect(row(seen, 'journals')).toEqual(['18', '19'])
    expect(seen.held).toBe(true)
  })

  it('refuses other content under a used key', async () => {
    const seen = await observe('changed')
    expect(answers(seen)).toEqual(['POSTED', 'REJECTED IDEMPOTENCY_KEY_REUSED'])
    expect(row(seen, 'balance', 'Dina Laras')).toEqual(['12500000.00', '11500000.00', '11500000.00'])
    expect(seen.held).toBe(true)
  })

  it('pays ten of a hundred withdrawals', async () => {
    const seen = await observe('withdrawals')
    // 1000000 / 100000 = 10 payments, the till falls by the same 1000000.
    expect(seen.steps.map(({ count, answer }) => `${count} ${answer}`)).toEqual(['10 POSTED', '90 REJECTED'])
    expect(row(seen, 'balance')).toEqual(['1000000.00', '0.00'])
    expect(row(seen, 'till')).toEqual(['100000000.00', '99000000.00'])
    expect(row(seen, 'journals')).toEqual(['18', '28'])
    expect(seen.held).toBe(true)
  })

  it('needs a second person', async () => {
    const seen = await observe('self-approval')
    expect(answers(seen)).toEqual(['PENDING_APPROVAL', 'REJECTED SELF_APPROVAL_FORBIDDEN', 'POSTED'])
    expect(row(seen, 'balance', 'Bahari Logistik')).toEqual(['850000000.00', '850000000.00', '550000000.00'])
    expect(row(seen, 'balance', 'Joko Susilo')).toEqual(['6400000.00', '6400000.00', '306400000.00'])
    expect(row(seen, 'requests')).toEqual(['0', '1', '0'])
    expect(seen.held).toBe(true)
  })

  it('refuses an unequal journal before it becomes a request', async () => {
    const seen = await observe('unbalanced')
    expect(answers(seen)).toEqual(['REJECTED UNBALANCED_JOURNAL'])
    expect(row(seen, 'requests')).toEqual(['0', '0'])
    expect(row(seen, 'journals')).toEqual(['18', '18'])
    expect(seen.held).toBe(true)
  })

  it('finds a changed record behind an intact seal', async () => {
    const seen = await observe('seal')
    expect(answers(seen)).toEqual(['POSTED', 'COMPLETED', 'PASS', 'FAIL'])
    const [stored, copied] = row(seen, 'stored')
    const [computed, changed] = row(seen, 'recomputed')
    expect(stored).toMatch(/^[0-9a-f]{64}$/)
    expect(copied).toBe(stored)
    expect(computed).toBe(stored)
    expect(changed).not.toBe(stored)
    expect(row(seen, 'maker')).toEqual(['TELLER01', 'TELLER02'])
    expect(seen.held).toBe(true)
  })

  it('never leaves a difference between debit and credit', async () => {
    for (const { id, run } of ALL) {
      const seen = await run()
      if (id !== 'seal') expect(row(seen, 'difference').every((value) => value === '0.00')).toBe(true)
    }
  })
})

it('lists every experiment once', () => {
  expect(ALL.map(({ id }) => id).toSorted()).toEqual([...EXPERIMENT_IDS].toSorted())
})

describe('the pages', () => {
  it('runs all experiments and leaves the bank of the visitor alone', async () => {
    const client = createSimClient()
    const before = JSON.stringify(await client.read('accounts/{accountNo}', { accountNo: '001400000001' }))
    openApp('/lab', client)
    expect(await screen.findAllByText('Not run yet')).toHaveLength(10)
    fireEvent.click(await screen.findByRole('button', { name: /Run all 10 experiments/ }))
    await waitFor(() => expect(screen.getAllByText('Rule held')).toHaveLength(10))
    expect(screen.getByText('The rule held in 10 of 10 experiments.')).toBeTruthy()
    expect(JSON.stringify(await client.read('accounts/{accountNo}', { accountNo: '001400000001' }))).toBe(before)
  })

  it('shows hypothesis, observation and rule of one experiment', async () => {
    openApp('/lab/withdrawals')
    expect(await screen.findByText(/10 are paid and 90 are refused/)).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /Withdraw 100 times|Run it again/ }))
    const steps = await screen.findByRole('list', { name: 'What was sent and answered' })
    expect(within(steps).getByText('90 more withdrawals')).toBeTruthy()
    expect(within(steps).getByText(/The available balance is not sufficient/)).toBeTruthy()
    const figures = within(screen.getByRole('table', { name: 'Before and after' }))
    expect(within(figures.getByRole('row', { name: /Cash in the till/ })).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['100.000.000', '99.000.000 (changed)'])
    await waitFor(() => expect(document.activeElement?.textContent).toContain('The rule held'))
  })

  it('explains an address without an experiment', async () => {
    openApp('/lab/nothing')
    expect(await screen.findByText('No experiment at this address')).toBeTruthy()
  })
})

it('says so when a rule does not hold, and when an experiment does not finish', async () => {
  // A broken engine cannot be had here, so the runs of two experiments are replaced.
  const broken = { ...(await observe('unbalanced')), held: false }
  vi.spyOn(ALL.find(({ id }) => id === 'unbalanced')!, 'run').mockResolvedValue(broken)
  vi.spyOn(ALL.find(({ id }) => id === 'seal')!, 'run').mockRejectedValue(new Error('stopped'))
  const { unmount } = openApp('/lab/unbalanced')
  fireEvent.click(await screen.findByRole('button', { name: /Send the unequal journal|Run it again/ }))
  expect(await screen.findByRole('group', { name: 'The rule did not hold' })).toHaveTextContent('This is a defect of the engine.')
  unmount()
  openApp('/lab/seal')
  fireEvent.click(await screen.findByRole('button', { name: /Change a sealed record|Run it again/ }))
  expect(await screen.findByRole('group', { name: 'The experiment did not finish' })).toBeTruthy()
  vi.restoreAllMocks()
})
