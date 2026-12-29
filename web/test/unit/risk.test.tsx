import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { createSimClient } from '@/data/sim-client'
import { evidenceOf, RULES, totalOf } from '@/pages/risk/evidence'
import { openApp } from '../support/app'
import { whole } from '../support/whole'

let sent = 0
async function send(client: BankClient, by: string, operation: string, payload: object, channel = 'TELLER') {
  const outcome = await client.demo!.senderAs(by).command(operation as never, payload as never, { requestKey: `risk-test-${(sent += 1)}`, channel: channel as never })
  if (outcome.kind !== 'RESULT' || outcome.result.error) throw new Error(JSON.stringify(outcome))
  return outcome.result
}
const flagsOf = async (client: BankClient) => (await client.read('risk/flags', {})).items
const highRisk = (client: BankClient, amount: string) => send(client, 'SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '003400000001', amount }, 'MOBILE')

describe('what made a rule apply', () => {
  it('adds up the split cash of one customer and stops at the flagged journal', async () => {
    const client = createSimClient()
    await send(client, 'TELLER21', 'TILL_OPEN', { amount: '10000000.00' })
    for (let count = 0; count < 11; count += 1) await send(client, 'TELLER21', 'CASH_DEPOSIT', { accountNo: '002400000001', amount: '50000000.00' })
    client.demo!.actAs('BACKOFC01')
    const [second, first] = await flagsOf(client)
    // The tenth deposit reaches 500000000, the eleventh is above it.
    expect([first, second].map((flag) => `${flag!.rule} ${flag!.amount}`)).toEqual(['R02_STRUCTURING 500000000.00', 'R02_STRUCTURING 550000000.00'])
    const evidence = await evidenceOf(client, first!)
    expect(evidence).toHaveLength(10)
    expect(evidence[0]!.reference).toBe(first!.reference)
    expect(totalOf(evidence)).toBe(first!.amount)
    expect(await evidenceOf(client, second!)).toHaveLength(11)
  })

  it('counts only debits the customer started, the seeded ones too', async () => {
    const client = createSimClient()
    for (let count = 0; count < 8; count += 1) await send(client, 'SVCCHNL', 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '10000.00' }, 'MOBILE')
    client.demo!.actAs('BACKOFC01')
    const [flag] = await flagsOf(client)
    // Two debits in the seed and eight here reach the limit of ten.
    expect(flag!.rule).toBe('R03_VELOCITY')
    expect(await evidenceOf(client, flag!)).toHaveLength(10)
  })

  it('needs one journal for an amount rule', async () => {
    const client = createSimClient()
    await highRisk(client, '99999999.00')
    await highRisk(client, '100000000.00')
    client.demo!.actAs('BACKOFC01')
    const flags = await flagsOf(client)
    expect(flags).toHaveLength(1)
    expect((await evidenceOf(client, flags[0]!)).map(({ amount }) => amount)).toEqual(['100000000.00'])
  })
})

it('every rule names a parameter that exists', async () => {
  const client = createSimClient()
  const { parameters } = (await client.read('params/{set}', { set: 'parameters' })) as unknown as { parameters: { key: string }[] }
  for (const { parameter } of RULES) expect(parameters.map(({ key }) => key)).toContain(parameter)
})

describe('the decision', () => {
  it('asks for a choice and a note, then records them once', async () => {
    const client = createSimClient()
    await highRisk(client, '100000000.00')
    client.demo!.actAs('BACKOFC01')
    const { user } = openApp('/risk/RF1', client)
    expect(await screen.findByText('A debit of Rp100.000.000 by a customer rated high risk.')).toBeInTheDocument()
    const record = screen.getByRole('button', { name: /Record decision/ })
    await user.click(record)
    expect(screen.getByText('Choose clear or escalate.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Clear/ })).toHaveFocus()
    await user.click(screen.getByRole('radio', { name: /Escalate/ }))
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Payment has no contract behind it')
    await user.click(record)
    await waitFor(() => expect(screen.getByRole('main')).toHaveTextContent('Payment has no contract behind it'))
    expect(screen.getByRole('main')).toHaveTextContent('Fajar Nugroho')
    expect(screen.queryByRole('button', { name: /Record decision/ })).not.toBeInTheDocument()
    expect((await flagsOf(client))[0]).toMatchObject({ status: 'ESCALATED', disposedBy: 'BACKOFC01' })
  })

  it('shows the decision of a colleague who was faster', async () => {
    const client = createSimClient()
    await highRisk(client, '100000000.00')
    client.demo!.actAs('BACKOFC01')
    const { user } = openApp('/risk/RF1', client)
    await user.click(await screen.findByRole('radio', { name: /Escalate/ }))
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Mine')
    await send(client, 'BACKOFC02', 'RISK_DISPOSITION', { flagId: 'RF1', disposition: 'CLEARED', note: 'Known supplier' })
    await user.click(screen.getByRole('button', { name: /Record decision/ }))
    expect(await screen.findByText('Known supplier')).toBeInTheDocument()
  })

  it('explains to a branch manager who decides, and that a number is unknown', async () => {
    const client = createSimClient()
    await highRisk(client, '100000000.00')
    client.demo!.actAs('BRMGR01')
    openApp('/risk/RF1', client)
    expect(await screen.findByText('Only the back office decides on flags. Your role can read them.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Fajar Nugroho/ })).toBeInTheDocument()
    window.location.hash = '/risk/RF9'
    expect(await screen.findByRole('heading', { name: 'There is no flag RF9' })).toBeInTheDocument()
  })
})

it('lists the rules with the limits in force', async () => {
  const client = createSimClient()
  client.demo!.actAs('BACKOFC01')
  openApp('/risk', client)
  const rules = within(await screen.findByRole('table', { name: 'Rules' }))
  await waitFor(() => expect(rules.getAllByText('Rp500.000.000')).toHaveLength(2))
  expect(rules.getByText('10 debits')).toBeInTheDocument()
})

it('offers the first flag to somebody who may transfer that much', async () => {
  const client = createSimClient()
  client.demo!.actAs('AUDITOR01')
  const { user } = openApp('/risk', client)
  expect(await screen.findByText(whole(/A transfer of Rp100\.000\.000 from 003-410-000001 would raise one/))).toBeInTheDocument()
  // A teller may transfer 50000000 alone, so the head teller is asked.
  await user.click(await screen.findByRole('button', { name: 'Open transfer as Yusuf Hamdani' }))
  await waitFor(() => expect(window.location.hash).toBe('#/transfer'))
  expect(await screen.findAllByDisplayValue('003-410-000001')).not.toHaveLength(0)
})
