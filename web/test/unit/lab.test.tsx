import { existsSync, readFileSync } from 'node:fs'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { DEADLOCK_TEST, SERVER_RUN } from '@/pages/lab/Evidence'
import { ALL, experimentOf, EXPERIMENT_IDS, type ExperimentId, type Observation } from '@/pages/lab/experiments'
import { LockTable } from '@/pages/lab/locks'
import { recordedRuns } from '@/pages/lab/recorded'
import { count } from '@/pages/parity/Record'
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

  it('starts a transfer over after a deadlock, and gives up after three attempts', async () => {
    const seen = await observe('deadlock')
    expect(answers(seen)).toEqual(['DEADLOCK', 'POSTED', 'FAILED CONCURRENCY_EXHAUSTED'])
    // retry.maxAttempts of the catalogue is 3.
    expect(seen.steps[2]!.count).toBe(3)
    expect(row(seen, 'balance', 'Dina Laras')).toEqual(['12500000.00', '12500000.00', '11500000.00', '11500000.00'])
    expect(row(seen, 'balance', 'Raka Putra')).toEqual(['7800000.00', '7800000.00', '8800000.00', '8800000.00'])
    expect(row(seen, 'journals')).toEqual(['18', '18', '19', '19'])
    expect(seen.held).toBe(true)
  })

  it('posts nothing to a closed day, and the same request to the next one', async () => {
    const seen = await observe('closed-day')
    expect(answers(seen)).toEqual(['COMPLETED', 'REJECTED BUSINESS_DAY_CLOSED', 'COMPLETED', 'COMPLETED', 'POSTED'])
    // Month end of scenario SC-012: 12500000 + 1541 interest - 308 tax - 10000 fee = 12491233, and 27603 - 5521 of the matured deposit = 12513315.
    expect(row(seen, 'balance', 'Dina Laras')).toEqual(['12500000.00', '12500000.00', '12513315.00', '11513315.00'])
    expect(row(seen, 'posted')).toEqual(['2026-01-30', '2026-01-30', '2026-02-02', '2026-02-02'])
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

describe('the lock model', () => {
  it('sees a circle, and only a circle', () => {
    const locks = new LockTable()
    expect(locks.request('one', 'A')).toBe('GRANTED')
    expect(locks.request('two', 'B')).toBe('GRANTED')
    expect(locks.request('three', 'A')).toBe('WAITS')
    expect(locks.request('one', 'B')).toBe('WAITS')
    expect(locks.request('two', 'A')).toBe('DEADLOCK')
    locks.release('two')
    expect(locks.request('one', 'B')).toBe('GRANTED')
  })

  it('closes a circle through a third program', () => {
    const locks = new LockTable()
    for (const [program, record] of [['one', 'A'], ['two', 'B'], ['three', 'C']] as const) locks.request(program, record)
    expect(locks.request('one', 'B')).toBe('WAITS')
    expect(locks.request('two', 'C')).toBe('WAITS')
    expect(locks.request('three', 'A')).toBe('DEADLOCK')
  })

  it('never blocks two transfers that lock in ascending order', () => {
    const locks = new LockTable()
    expect(locks.request('there', 'A')).toBe('GRANTED')
    expect(locks.request('back', 'A')).toBe('WAITS')
    expect(locks.request('there', 'B')).toBe('GRANTED')
  })
})

describe('the evidence', () => {
  it('names a recorded run of the reference for every experiment but the two without one', () => {
    const missing = ALL.filter((experiment) => recordedRuns(experiment).length === 0).map(({ id }) => id)
    expect(missing).toEqual(['deadlock', 'seal'])
    expect(existsSync(`../${DEADLOCK_TEST}`)).toBe(true)
  })

  it('names the recorded suite the deadlock test belongs to, and what that file holds', async () => {
    // Maven runs every class that ends in IT with "verify", so the counts contain this one.
    const { suiteCommand, passed, counts } = JSON.parse(readFileSync(`../${SERVER_RUN}`, 'utf8')) as { suiteCommand: string; passed: boolean; counts: { tests: number } }
    expect([suiteCommand, passed]).toEqual(['cd server && mvn -B verify', true])
    openApp('/lab/deadlock')
    const evidence = within(await screen.findByRole('region', { name: 'Evidence' }))
    expect(evidence.getByText(/It belongs to the recorded run of the server suite. That file holds only counts/)).toBeTruthy()
    expect(evidence.getByText(DEADLOCK_TEST)).toBeTruthy()
    expect(evidence.getByText(SERVER_RUN)).toBeTruthy()
    expect(evidence.queryByText(/not recorded/)).toBeNull()

    fireEvent.click(evidence.getByRole('link', { name: 'See the counts' }))
    await waitFor(() => expect(window.location.hash).toBe('#/parity?view=measured'))
    const tests = within(await screen.findByRole('region', { name: 'Tests' }))
    expect(tests.getByRole('row', { name: /Java server with PostgreSQL/ })).toHaveTextContent(count(counts.tests))
  })

  it('reads every figure from the file it names', () => {
    for (const { file, commit, finishedAt, passed, values } of ALL.flatMap(recordedRuns)) {
      expect(existsSync(`../${file}`)).toBe(true)
      expect(commit).toMatch(/^[0-9a-f]{40}$/)
      expect(finishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(passed).toBe(true)
      expect(Object.values(values).every((value) => value !== undefined)).toBe(true)
    }
  })

  it('shows what each engine has seen, and that nothing ran on an IBM i', async () => {
    openApp('/lab/withdrawals')
    const evidence = within(await screen.findByRole('region', { name: 'Evidence' }))
    expect(evidence.getByText(/100 withdrawals were under way at the same moment. 10 were paid, 90 were refused/)).toBeTruthy()
    expect(evidence.getAllByText(/^Recorded on .*, commit [0-9a-f]{7}, PostgreSQL .* processors, /)).toHaveLength(2)
    expect(evidence.getByText('Nothing has run on an IBM i yet.')).toBeTruthy()
  })
})

describe('the pages', () => {
  it('runs all experiments and leaves the bank of the visitor alone', async () => {
    const client = createSimClient()
    const before = JSON.stringify(await client.read('accounts/{accountNo}', { accountNo: '001400000001' }))
    openApp('/lab', client)
    expect(await screen.findAllByText('Not run yet')).toHaveLength(12)
    fireEvent.click(await screen.findByRole('button', { name: /Run all 12 experiments/ }))
    await waitFor(() => expect(screen.getAllByText('Rule held')).toHaveLength(12))
    expect(screen.getByText('The rule held in 12 of 12 experiments.')).toBeTruthy()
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
