import calendar from '@contracts/catalog/calendar.json'
import limits from '@contracts/catalog/limits.json'
import operations from '@contracts/catalog/operations.json'
import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BankClient } from '@/data/client'
import { newRequestKey } from '@/data/intent'
import { createSimClient } from '@/data/sim-client'
import { admin } from '@/i18n/admin.id'
import { CHANNEL_ONLY, RIGHTS } from '@/pages/admin/rights'
import { formatPercent, parseValue, type Limits } from '@/pages/admin/values'
import { openApp, setWidth } from '../support/app'
import { must } from '../support/history'

const parametersOf = async (client: BankClient) => ((await client.read('params/{set}', { set: 'parameters' })) as unknown as { parameters: (Limits & { key: string })[] }).parameters
const rights = RIGHTS.flatMap((group) => group.rights)
const right = (operation: string) => rights.find((item) => item.operation === operation)!

describe('a new parameter value', () => {
  const rate: Limits = { type: 'RATE', value: '20.000000' }
  const money: Limits = { type: 'MONEY_IDR', value: '500000000.00' }
  const count: Limits = { type: 'INTEGER', value: '10', min: 1, max: 9999 }

  it.each([
    [rate, '12,5', '12.500000'],
    [rate, '100', '100.000000'],
    [rate, '0,000001%', '0.000001'],
    [money, '400.000.000', '400000000.00'],
    [money, 'Rp 0', '0.00'],
    [count, ' 25 ', '25'],
  ])('is read the way the engine stores it: %j %s', (parameter, text, value) => {
    expect(parseValue(parameter, text)).toEqual({ ok: true, value })
  })

  it.each([
    [rate, '', 'EMPTY'],
    [rate, '12.5', 'FORMAT'],
    [rate, '100,1', 'RANGE'],
    [rate, '1,1234567', 'SCALE'],
    [rate, '20,0', 'SAME'],
    [money, '100,50', 'SCALE'],
    [money, '500000000', 'SAME'],
    [money, '-5', 'FORMAT'],
    [count, '0', 'RANGE'],
    [count, '10000', 'RANGE'],
    [count, '2,5', 'FORMAT'],
  ])('is refused before it is sent: %j %s', (parameter, text, problem) => {
    expect(parseValue(parameter, text)).toEqual({ ok: false, problem })
  })

  it('is accepted by the engine whenever the page accepts it', async () => {
    const client = createSimClient()
    client.demo!.actAs('ADMIN01')
    for (const parameter of await parametersOf(client)) {
      const parsed = parseValue(parameter, '7')
      expect(parsed, parameter.key).toMatchObject({ ok: true })
      const outcome = await client.command('PARAMETER_UPDATE', { key: parameter.key, value: parsed.ok ? parsed.value : '', reason: 'Test' }, { requestKey: newRequestKey(), channel: 'TELLER' })
      expect(outcome).toMatchObject({ kind: 'RESULT', result: { status: 'PENDING_APPROVAL' } })
    }
  })

  it('shows percentages without empty decimals', () => {
    expect([formatPercent('20.000000'), formatPercent('0.500000'), formatPercent('2.250000')]).toEqual(['20%', '0,5%', '2,25%'])
  })
})

describe('words for the catalogue', () => {
  it('names every parameter, holiday and fee', async () => {
    const keys = (await parametersOf(createSimClient())).flatMap(({ key }) => [`param.${key}`, `effect.${key}`])
    expect(Object.keys(admin.en)).toEqual(expect.arrayContaining([...keys, ...calendar.holidays.map(({ name }) => `holiday.${name}`), ...limits.fees.map(({ code }) => `fee.${code}`)]))
  })
})

describe('rights', () => {
  it('lists every operation of the catalogue exactly once', () => {
    const listed = [...rights.map(({ operation }) => operation as string), ...CHANNEL_ONLY].sort()
    expect(listed).toEqual(operations.operations.map(({ code }) => code).sort())
    expect(CHANNEL_ONLY).toEqual(['ATM_WITHDRAWAL', 'INCOMING_CREDIT'])
  })

  it('says who does and who approves', () => {
    expect(right('CASH_DEPOSIT')).toMatchObject({ rule: 'OVER_AUTHORITY', makers: ['TELLER', 'HEAD_TELLER'], checkers: ['HEAD_TELLER', 'BRANCH_MANAGER'] })
    expect(right('PARAMETER_UPDATE')).toMatchObject({ rule: 'ALWAYS', makers: ['ADMIN'], checkers: ['ADMIN'] })
    expect(right('CIF_CREATE')).toMatchObject({ rule: 'NEVER', makers: ['CUSTOMER_SERVICE'], checkers: [] })
  })
})

it('changes a parameter only after a second administrator approved', async () => {
  const client = createSimClient()
  client.demo!.actAs('ADMIN01')
  const { user } = openApp('/admin', client)
  await user.click(await screen.findByRole('button', { name: 'Change Large cash' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
  expect(dialog.getByText('Enter the new value.')).toBeInTheDocument()
  await user.type(dialog.getByRole('textbox', { name: 'New value' }), '400.000.000')
  expect(dialog.getByText('Rp500.000.000 becomes Rp400.000.000.')).toBeInTheDocument()
  await user.type(dialog.getByRole('textbox', { name: 'Reason' }), 'New threshold')
  await user.click(dialog.getByRole('button', { name: 'Send for approval' }))
  expect(await screen.findByRole('heading', { name: 'What is asked for' })).toBeInTheDocument()
  expect(screen.getByRole('main')).toHaveTextContent('Rp400.000.000')
  const valueNow = async () => (await parametersOf(client)).find(({ key }) => key === 'risk.largeCash.idr')?.value
  expect(await valueNow()).toBe('500000000.00')

  client.demo!.actAs('ADMIN02')
  await must(client, 'APPROVE', { approvalId: 'AP1' })
  expect(await valueNow()).toBe('400000000.00')
})

it('explains one role and shows a month of the calendar', async () => {
  const client = createSimClient()
  const { user } = openApp('/admin?view=roles', client)
  await user.selectOptions(await screen.findByLabelText('Role'), 'AUDITOR')
  expect(await screen.findByText('Nothing. This role only reads.')).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Calendar' }))
  expect(window.location.hash).toBe('#/admin?view=calendar')
  const month = await screen.findByRole('table', { name: 'January 2026' })
  // 31 days less nine weekend days less New Year on a Thursday and Isra Mikraj on a Friday are 20 business days.
  await waitFor(() => expect(within(month).getAllByText(/No business day/)).toHaveLength(11))
  await user.click(screen.getByRole('button', { name: 'Next month' }))
  expect(await screen.findByRole('table', { name: 'February 2026' })).toBeInTheDocument()
  expect(screen.getByRole('list', { name: 'Days with a meaning' })).toHaveTextContent('Lunar New Year')
})

describe('on a phone', () => {
  beforeEach(() => setWidth(390))

  it('names the figures of a limit and of a payment rail, because the headings are gone', async () => {
    openApp('/admin?view=limits')
    expect(await screen.findByRole('button', { name: /ATM.*One time 2\.500\.000.*One day 10\.000\.000/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /BI-RTGS.*Fee 30\.000.*From 100\.000\.001.*Up to 999\.999\.999\.999/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Teller.*Rp50\.000\.000.*US\$3\.000,00/ })).toBeInTheDocument()
  })

  it('says who does and who approves an operation', async () => {
    openApp('/admin?view=roles')
    expect(await screen.findByRole('button', { name: /Close account.*Done by: Customer service.*Approval always needed: Branch manager/ })).toBeInTheDocument()
  })
})
