import { screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { newRequestKey } from '@/data/intent'
import { SimulationEngine } from '@/engine'
import { verifySeals } from '@/engine/audit'
import { alterCopy, digestOf, readSealed, sealedLine, verifyChain, type AuditRecord } from '@/pages/audit/seal'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'

const record: AuditRecord = {
  auditNo: 7, occurredAt: '2026-01-30T09:15:00+07:00', businessDate: '2026-01-30', userId: 'TELLER01', role: 'TELLER', branch: '001', channel: 'TELLER',
  operation: 'TRANSFER_INTERNAL', requestKey: 'web-1', outcome: 'POSTED', errorCode: null, reference: 'NX40019', approvalId: null, correlationId: 'c-1', payloadDigest: 'ab', executionMs: 3, replayed: false,
}

describe('the sealed text', () => {
  it('writes one record as compact JSON with sorted columns and without empty ones', () => {
    expect(sealedLine(record)).toBe(
      '{"audit_no":7,"branch_code":"001","business_date":"2026-01-30","channel":"TELLER","correlation_id":"c-1","execution_ms":3,"occurred_at":"2026-01-30T09:15:00+07:00","operation":"TRANSFER_INTERNAL","outcome":"POSTED","payload_digest":"ab","reference":"NX40019","replayed":"N","request_key":"web-1","role_code":"TELLER","user_id":"TELLER01"}',
    )
  })

  it('starts an empty first seal from nothing', async () => {
    // SHA-256 of an empty text, a published test value.
    expect(await digestOf(null, [])).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
})

describe('the chain of three days', () => {
  const engine = SimulationEngine.fromCoreSeed()
  const client = createSimClient(engine)
  beforeAll(async () => {
    await closeDays(client, 3, async (day) => {
      if (day > 0) await must(client, 'TILL_OPEN', { amount: '1000000.00' })
      await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1000.00' })
    })
    client.demo!.actAs('AUDITOR01')
  })

  it('is recomputed in the browser with the digests of the engine', async () => {
    const { seals, records } = await readSealed(client)
    const checks = await verifyChain(seals, records)
    expect(checks.map(({ own, link }) => own && link)).toEqual([true, true, true])
    expect(checks.map(({ recomputed }) => recomputed)).toEqual(verifySeals(engine.state).map(({ actual }) => actual))
    // Day one seals the transfer and the till close. Its end of day, month end and start of day belong to day two.
    expect(seals.map(({ recordCount }) => recordCount)).toEqual([2, 6, 5])
  })

  it('finds a changed record, and a rewritten seal at the next one', async () => {
    const { seals, records } = await readSealed(client)
    const verdict = async (...args: [Parameters<typeof alterCopy>[3], Parameters<typeof alterCopy>[4]]) => {
      const altered = await alterCopy(seals, records, 1, ...args)
      return { altered, checks: (await verifyChain(altered.seals, altered.records)).map(({ own, link }) => `${own ? 'own' : '-'} ${link ? 'link' : '-'}`) }
    }
    for (const change of ['user', 'outcome', 'removed'] as const) {
      expect((await verdict(change, 'NONE')).checks).toEqual(['- link', 'own link', 'own link'])
      expect((await verdict(change, 'ONE')).checks).toEqual(['own link', 'own -', 'own link'])
    }
    const hidden = await verdict('user', 'ALL')
    expect(hidden.checks).toEqual(['own link', 'own link', 'own link'])
    expect(hidden.altered.seals.at(-1)!.digest).not.toBe(seals.at(-1)!.digest)
    // Only copies were touched.
    expect(verifySeals(engine.state).every(({ intact }) => intact)).toBe(true)
  })
})

it('keeps filters in the address and explains a refused command', async () => {
  const client = createSimClient()
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1000.00' })
  await client.command('CASH_WITHDRAWAL', { accountNo: '001400000005', amount: '1000001.00' }, { requestKey: newRequestKey(), channel: 'TELLER' })
  client.demo!.actAs('AUDITOR01')
  const { user } = openApp('/audit', client)
  await user.selectOptions(await screen.findByLabelText('Outcome'), 'REJECTED')
  expect(window.location.hash).toBe('#/audit?outcome=REJECTED')
  await waitFor(() => expect(screen.queryByText('NX40019')).not.toBeInTheDocument())
  await user.click(screen.getByRole('button', { name: 'Record 2' }))
  const detail = within(screen.getByRole('dialog'))
  expect(detail.getByText(/NXB1106/)).toBeInTheDocument()
  expect(detail.getByText('Nothing was posted by this command.')).toBeInTheDocument()
  expect(detail.getByText('Not sealed yet. The next end of day seals it.')).toBeInTheDocument()
})

it('verifies the chain on the page and breaks a copy of it', async () => {
  const client = createSimClient()
  await closeDays(client, 1)
  client.demo!.actAs('AUDITOR01')
  const { user } = openApp('/audit/seals', client)
  await user.click(await screen.findByRole('button', { name: 'Verify the chain' }))
  expect(await screen.findByText('Intact')).toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'Change the copy and verify' }))
  expect(await screen.findByRole('group', { name: 'Found. The seal of 30 Jan 2026 no longer matches its records.' })).toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('And to hide it'), 'ALL')
  await user.click(screen.getByRole('button', { name: 'Change the copy and verify' }))
  expect(await screen.findByRole('group', { name: /The copy verifies/ })).toBeInTheDocument()
})

it('says that nothing was verified when the records cannot be read', async () => {
  const client = createSimClient()
  await closeDays(client, 1)
  client.demo!.actAs('AUDITOR01')
  const { user } = openApp('/audit/seals', client)
  await user.click(await screen.findByRole('button', { name: 'Verify the chain' }))
  expect(await screen.findByText('Every seal matches its records, 1 checked. Computed in this browser.')).toBeInTheDocument()
  client.demo!.setNetwork('OFFLINE')
  await user.click(screen.getByRole('button', { name: 'Verify the chain' }))
  expect(await screen.findByText('The records could not be read, so nothing was verified. Try again.')).toBeInTheDocument()
  // The result of before does not stand for the records of now, and the page can be used again.
  expect(screen.queryByText('Intact')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Verify the chain' })).toBeEnabled()
})

it('finds what the synthetic channels sent', async () => {
  const client = createSimClient()
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '1000.00' })
  await client.demo!.senderAs().command('ATM_WITHDRAWAL', { accountNo: '001400000002', amount: '100000.00', terminalId: 'SYN-ATM-01' }, { requestKey: newRequestKey(), channel: 'ATM' })
  client.demo!.actAs('AUDITOR01')
  const { user } = openApp('/audit', client)
  await user.selectOptions(await screen.findByLabelText('User'), 'Synthetic channels, SVCCHNL')
  const table = within(await screen.findByRole('table', { name: 'Records' }))
  await waitFor(() => expect(table.getAllByRole('row')).toHaveLength(1 + 1))
  expect(table.getByText('ATM withdrawal')).toBeInTheDocument()
})

it.each([['/audit', 'No command has been sent yet.'], ['/audit?user=TELLER02', 'No record matches these filters.']])('says in the message line of %s too that there is nothing to choose', async (path, text) => {
  const client = createSimClient()
  client.demo!.actAs('AUDITOR01')
  openApp(path, client)
  expect(await screen.findByText(text)).toBeInTheDocument()
})
