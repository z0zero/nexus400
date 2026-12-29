import { readdirSync, readFileSync } from 'node:fs'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { LANGUAGES } from '@/i18n/core'
import { session } from '@/i18n/session.id'
import { fit, readEntry } from '@/pages/terminal/screens'
import { openApp } from '../support/app'
import { must } from '../support/history'

const panel = (code: string) => screen.findByRole('region', { name: new RegExp(code) })

/** Signs on as someone and stands on the menu. */
async function start(userId?: string) {
  const client = createSimClient()
  if (userId) client.demo!.actAs(userId)
  const app = openApp('/terminal', client)
  await panel('NXSGN01')
  await app.user.keyboard('{Enter}')
  await panel('NXMENU')
  const option = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^Selection/ })
  return { ...app, client, option, choose: (number: string) => app.user.type(option(), `${number}{Enter}`) }
}

describe('entries', () => {
  it('tells accounts and references apart', () => {
    expect(readEntry('001-400-000001')).toEqual({ accountNo: '001400000001' })
    expect(readEntry(' nx40018 ')).toEqual({ reference: 'NX40018' })
    expect([readEntry('4711'), readEntry('NX'), readEntry('')]).toEqual([undefined, undefined, undefined])
  })
  it('cuts text to its field', () => expect([fit('Reversal', 4), fit('Ok', 4)]).toEqual(['Reve', 'Ok']))
})

describe('the second line of a transfer', () => {
  it.each([
    ['SIMULATION', 'Browser simulation'],
    ['REFERENCE', 'Java reference'],
    ['NATIVE', 'Native IBM i'],
  ] as const)('names the engine %s and the business date', async (mode, name) => {
    const { client, choose } = await start()
    act(() => client.engine.set(mode))
    await choose('1')
    const screen = within(await panel('NXTRF01'))
    expect(screen.getByText(name)).toBeInTheDocument()
    expect(screen.getByText('30 Jan 2026')).toBeInTheDocument()
  })
})

describe('the keyboard', () => {
  it('locks on a wrong key until reset and keeps the field', async () => {
    const { user, option } = await start()
    await user.type(option(), '1x')
    expect(option()).toHaveValue('1')
    expect(screen.getByText('II')).toBeInTheDocument()
    await user.type(option(), '2{Enter}')
    expect(option()).toHaveValue('1')
    // Escape resets first. Only the next one goes back.
    await user.keyboard('{Escape}')
    expect(screen.queryByText('II')).not.toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(await panel('NXTRF01')).toBeInTheDocument()
  })

  it('clears the rest of a field with field exit and moves on', async () => {
    const { user, choose } = await start()
    await choose('1')
    await panel('NXTRF01')
    const amount = screen.getByRole<HTMLInputElement>('textbox', { name: /^Amount/ })
    const narrative = screen.getByRole<HTMLInputElement>('textbox', { name: /^Description/ })
    await user.type(narrative, 'Rent January')
    narrative.setSelectionRange(4, 4)
    fireEvent.keyDown(narrative, { key: '+', code: 'NumpadAdd' })
    expect(narrative).toHaveValue('Rent')
    expect(amount).toHaveValue('')
    expect(screen.getByRole('combobox', { name: /^Debit account/ })).toHaveFocus()
  })

  it('resets from the legend without sending the screen', async () => {
    const { user, option } = await start()
    await user.type(option(), '1x')
    await user.click(screen.getByRole('button', { name: 'Ctrl=Reset' }))
    expect(await panel('NXMENU')).toBeInTheDocument()
    expect(option()).toHaveValue('1')
  })
})

describe('the menu', () => {
  it('refuses an unknown option and one the role may not use', async () => {
    const { user, option, choose } = await start('OPER01')
    await choose('7')
    expect(within(await panel('NXMENU')).getByText('Option 7 is not on this menu.')).toBeInTheDocument()
    await user.clear(option())
    await choose('1')
    expect(within(await panel('NXMENU')).getByText(/NXB1301/)).toHaveTextContent('Your role does not permit this operation.')
  })

  it('signs off with option 90', async () => {
    const { choose } = await start()
    await choose('90')
    expect(within(await panel('NXSGN01')).getByText('You signed off.')).toBeInTheDocument()
  })
})

describe('what the page says about the native screens', () => {
  const SOURCES = '../native/ibmi/qddssrc'
  /** The word of each display file in the two languages. A new file needs one, and its place in the sentence. */
  const SCREENS: Readonly<Record<string, readonly [string, string]>> = {
    nxmenud: ['menu', 'menu'],
    nxtrf01d: ['transfer', 'transfer'],
    nxinq01d: ['posting inquiry', 'lihat pembukuan'],
    nxapr01d: ['approvals', 'persetujuan'],
    nxord01d: ['payment orders in doubt', 'perintah pembayaran yang belum pasti'],
    nxbch01d: ['batch', 'batch'],
  }

  it.each(LANGUAGES)('names every display file of the native source in %s', (language) => {
    const files = readdirSync(SOURCES).filter((name) => name.endsWith('.dspf')).map((name) => name.replace('.dspf', ''))
    expect(files.toSorted()).toEqual(Object.keys(SCREENS).toSorted())
    const [first] = session[language]['about.native'].split('. ')
    for (const file of files) expect(first).toContain(SCREENS[file]![LANGUAGES.indexOf(language)])
  })

  it('is right about the options of the two menus', async () => {
    const native = [...readFileSync(`${SOURCES}/nxmenud.dspf`, 'utf8').matchAll(/' ?(\d+)\. ([^']+)'/g)].map(([, number, label]) => `${number} ${label}`)
    expect(native).toEqual(['1 Internal transfer', '2 Posting inquiry', '3 Approvals', '4 Payment orders in doubt', '5 Batch monitor', '90 Sign off'])
    await start()
    const menu = await panel('NXMENU')
    for (const [label, number] of [['Internal transfer', 1], ['Posting inquiry', 2], ['Journal of the day', 3], ['Approval requests', 4], ['Batch status', 5]] as const) expect(menu.textContent).toMatch(new RegExp(`${number}\\. ?${label}`))
    expect(menu).not.toHaveTextContent(/in doubt/)
    expect(session.en['about.native']).toContain('The journal of the day exists only here and the orders in doubt only there, so the two menus number their options differently.')
  })
})

it('posts a transfer as channel 5250 and shows the journal it became', async () => {
  const { user, client, choose } = await start()
  await choose('1')
  await panel('NXTRF01')
  await user.type(screen.getByRole('combobox', { name: /^Debit account/ }), '001400000001')
  await user.type(screen.getByRole('combobox', { name: /^Credit account/ }), '001400000002')
  await user.type(screen.getByRole('textbox', { name: /^Amount/ }), '500000{Enter}')
  await panel('NXTRF02')
  await user.keyboard('{Enter}')
  const inquiry = within(await panel('NXINQ01'))
  expect(inquiry.getByText('Posted. Reference NX40019.')).toBeInTheDocument()
  // Dina Laras had 12.500.000 and Raka Putra 7.800.000.
  expect(await inquiry.findByText('Balance 12.000.000')).toBeInTheDocument()
  expect(inquiry.getByText('Balance 8.300.000')).toBeInTheDocument()
  expect(await client.read('journals/{reference}', { reference: 'NX40019' })).toMatchObject({ channel: '5250', maker: 'TELLER01', amount: '500000.00' })
  // The finished transfer is no longer below this screen.
  await user.keyboard('{Escape}')
  expect(await panel('NXMENU')).toBeInTheDocument()
})

it('shows the postings of an account with the balance after each, newest first', async () => {
  const { user, choose } = await start()
  await choose('2')
  const field = screen.getByRole('textbox', { name: /^Account or reference/ })
  await user.type(field, '4711{Enter}')
  expect(field).toBeInvalid()
  await user.clear(field)
  await user.type(field, '001400000001{Enter}')
  const inquiry = within(await panel('NXINQ01'))
  expect(await inquiry.findByText('Ledger 12.500.000, available 12.500.000 IDR')).toBeInTheDocument()
  expect(inquiry.getAllByText(/^NX400/).map((cell) => cell.textContent)).toEqual(['NX40018', 'NX40015', 'NX40014', 'NX40001'])
  expect(inquiry.getAllByText(/^Balance/)[3]).toHaveTextContent('Balance 13.150.000')
  await user.clear(field)
  await user.type(field, 'NX99999{Enter}')
  expect(await inquiry.findByText(/NXB1602/)).toBeInTheDocument()
})

it('lists the journal of the day and displays a line with option 5', async () => {
  const { user, choose } = await start()
  await choose('3')
  const list = within(await panel('NXJRN01'))
  const first = await list.findByRole('textbox', { name: 'Option for NX40018' })
  await user.type(first, '2{Enter}')
  expect(list.getByText('Option 2 is not valid here. Type 5 to display.')).toBeInTheDocument()
  await user.clear(first)
  await user.type(first, '5{Enter}')
  expect(await screen.findByRole('textbox', { name: /^Account or reference/ })).toHaveValue('NX40018')
  await user.keyboard('{Escape}')
  expect(await panel('NXJRN01')).toBeInTheDocument()
})

it('shows a request of another person and where to decide it', async () => {
  const client = createSimClient()
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '001400000002', amount: '60000000.00' })
  client.demo!.actAs('HEADTLR01')
  const { user } = openApp('/terminal', client)
  await panel('NXSGN01')
  await user.keyboard('{Enter}')
  await user.type(await screen.findByRole('textbox', { name: /^Selection/ }), '4{Enter}')
  await user.type(await screen.findByRole('textbox', { name: 'Option for AP1' }), '5{Enter}')
  const request = within(await panel('NXAPR02'))
  expect(await request.findByText('60.000.000 IDR')).toBeInTheDocument()
  await user.keyboard('{F9}')
  await waitFor(() => expect(window.location.hash).toBe('#/approvals/AP1'))
})

it('says that a batch has not run', async () => {
  const { user, choose } = await start('OPER01')
  await choose('5')
  await user.type(await screen.findByRole('textbox', { name: 'Option for End of day' }), '5{Enter}')
  expect(within(await panel('NXBAT01')).getByText('This batch has not run for that date.')).toBeInTheDocument()
})
