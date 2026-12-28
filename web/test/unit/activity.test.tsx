import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { SimulationEngine } from '@/engine'
import { jobsOf } from '@/pages/batch/jobs'
import { isDemoTraffic, sendTraffic } from '@/pages/batch/traffic'
import { openApp } from '../support/app'

const send = (client: ReturnType<typeof createSimClient>, signal = new AbortController().signal) => {
  const counts: number[] = []
  return sendTraffic(client, { signal, pace: 0, onSent: (count) => counts.push(count) }).then(() => counts)
}

describe('demo traffic', () => {
  it('goes through the real command path and keeps its label', async () => {
    const client = createSimClient()
    await send(client)
    expect((await client.read('auth/me', {})).userId).toBe('TELLER01')
    client.demo!.actAs('AUDITOR01')
    const { items } = await client.read('audit', { size: 200 })
    expect(items.map(({ outcome, errorCode, replayed }) => `${outcome}${replayed ? ' again' : ''}${errorCode ? ` ${errorCode}` : ''}`).reverse()).toEqual([
      'POSTED', 'POSTED', 'POSTED', 'POSTED', expect.stringMatching(/^REJECTED NXB/), 'POSTED', 'POSTED again', 'POSTED', 'REJECTED NXB1106', 'PENDING_APPROVAL', 'POSTED', 'COMPLETED',
    ])
    expect(items.every(({ requestKey }) => isDemoTraffic(requestKey))).toBe(true)
    // 7800000 + 150000 at the counter - 75000 by phone, once - 100000 from the machine
    expect((await client.read('accounts/{accountNo}', { accountNo: '001400000002' })).ledgerBalance).toBe('7775000.00')
    const jobs = jobsOf(items)
    expect(jobs).toHaveLength(9)
    expect(jobs.find(({ userId }) => userId === 'TELLER01')).toMatchObject({ channel: 'TELLER', commands: 3, refused: 1 })
    expect(jobs.find(({ channel }) => channel === 'MOBILE')).toMatchObject({ userId: 'SVCCHNL', commands: 2, refused: 0 })
  })

  it('stops when the page is left', async () => {
    const client = createSimClient()
    const controller = new AbortController()
    controller.abort()
    expect(await send(client, controller.signal)).toEqual([])
  })
})

it('a bank without keep never touches the bank of the tab', async () => {
  const kept = createSimClient()
  await send(createSimClient(SimulationEngine.fromCoreSeed(), { keep: false }))
  expect(sessionStorage.getItem('nexus400.snapshot')).toBeNull()
  expect((await kept.read('accounts/{accountNo}', { accountNo: '001400000002' })).ledgerBalance).toBe('7800000.00')
})

describe('the monitor', () => {
  it('lists jobs and commands for the auditor and filters them', async () => {
    const client = createSimClient()
    await send(client)
    client.demo!.actAs('AUDITOR01')
    const { user } = openApp('/activity', client)
    const work = within(await screen.findByRole('table', { name: 'Work' }))
    expect(work.getAllByRole('row')).toHaveLength(1 + 9)
    await user.selectOptions(screen.getByLabelText('Channel'), 'MOBILE')
    expect(window.location.hash).toBe('#/activity?channel=MOBILE')
    expect(within(screen.getByRole('table', { name: 'Commands' })).getAllByRole('row')).toHaveLength(1 + 2)
    expect(within(screen.getByRole('table', { name: 'Commands' })).getByText('Posted, replayed')).toBeInTheDocument()
  })

  it('shows an operator the batches and says who may read commands', async () => {
    const client = createSimClient()
    client.demo!.actAs('OPER01')
    openApp('/activity', client)
    expect(await screen.findByText('No job has done anything yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Dimas Prakoso/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate demo traffic' })).not.toBeInTheDocument()
  })
})

it('says how much of the demo traffic could be sent when the network is gone', async () => {
  const client = createSimClient()
  client.demo!.actAs('AUDITOR01')
  const { user } = openApp('/activity', client)
  await user.click(await screen.findByRole('button', { name: 'Generate demo traffic' }))
  client.demo!.setNetwork('OFFLINE')
  await user.click(screen.getByRole('button', { name: 'Send 12 commands' }))
  expect(await screen.findByText('No network connection. 0 of 12 demo commands were sent.')).toBeInTheDocument()
})
