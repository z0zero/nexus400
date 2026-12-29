import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { changeText, checkDeal, checkRate, dealLines, dealOf, effectOf, otherSides, parseRate, positionOf, rateDifference, rateOf, tidyRate } from '@/pages/fx/rules'
import { axisAround, axisFromZero } from '@/ui/charts/series'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'
import { posted, previewed } from '../support/lines'

const DINA = '001400000001'
const DINA_USD = '001420000001'
const BIMA = '002400000001'
const BIMA_USD = '002420000001'
const USD = { currency: 'USD', rateDate: '2026-01-30', buy: '16650.000000', mid: '16750.000000', sell: '16850.000000' } as const

describe('a deal', () => {
  it('uses the buying rate when the customer sells and the selling rate when the customer buys', () => {
    // 100 × 16,650 = 1,665,000; 100 × 16,850 = 1,685,000; middle 1,675,000
    expect(dealOf(USD, true, '100.00')).toMatchObject({ rate: '16650.000000', idr: '1665000.00', atMiddle: '1675000.00', margin: '10000.00' })
    expect(dealOf(USD, false, '100.00')).toMatchObject({ rate: '16850.000000', idr: '1685000.00', atMiddle: '1675000.00', margin: '10000.00' })
  })

  it('rounds half a rupiah up', () => {
    // 0.01 × 16,650 = 166.5 and 0.01 × 16,850 = 168.5
    expect(dealOf(USD, true, '0.01').idr).toBe('167.00')
    expect(dealOf(USD, false, '0.01').idr).toBe('169.00')
    // 33.33 × 16,650.123456 = 554,948.61
    expect(dealOf({ ...USD, buy: '16650.123456' }, true, '33.33').idr).toBe('554949.00')
  })

  it.each([
    ['sells', BIMA_USD, BIMA, '250.50'],
    ['buys', DINA, DINA_USD, '120.25'],
  ])('is previewed as it posts when the customer %s', async (_, fromNo, toNo, foreign) => {
    const client = createSimClient()
    const [from, to] = [await client.read('accounts/{accountNo}', { accountNo: fromNo }), await client.read('accounts/{accountNo}', { accountNo: toNo })]
    const { items } = await client.read('fx/rates', {})
    const deal = dealOf(items.find(({ currency }) => currency === 'USD')!, from.currency === 'USD', foreign)
    const { reference, result } = await must(client, 'FX_DEAL', { fromAccountNo: fromNo, toAccountNo: toNo, foreignAmount: foreign })
    const lines = await posted(client, reference)
    expect(previewed(dealLines(from, to, deal))).toEqual(lines)
    expect(lines).toHaveLength(8)
    expect(result).toMatchObject({ rate: deal.rate, idrAmount: deal.idr })
  })

  it('leaves the margin in the position', async () => {
    const client = createSimClient()
    await must(client, 'FX_DEAL', { fromAccountNo: DINA_USD, toAccountNo: DINA, foreignAmount: '100.00' })
    client.demo!.actAs('FINANCE01')
    const { rows } = await client.read('gl/trial-balance', {})
    expect(positionOf(rows)).toEqual({ open: [{ currency: 'USD', open: '100.00' }], paid: '1665000.00' })
    expect(rows.filter((row) => row.class === 'INCOME')).toEqual([])
  })

  it('offers only the accounts of the other side', async () => {
    const client = createSimClient()
    const from = await client.read('accounts/{accountNo}', { accountNo: DINA })
    const { items } = await client.read('customers/{cifNo}/accounts', { cifNo: from.cifNo })
    expect(otherSides(from, items).map(({ accountNo }) => accountNo)).toEqual([DINA_USD])
    expect(otherSides(items.find(({ accountNo }) => accountNo === DINA_USD), items).every(({ currency }) => currency === 'IDR')).toBe(true)
  })

  it('names every problem', async () => {
    const client = createSimClient()
    const [from, to] = [await client.read('accounts/{accountNo}', { accountNo: DINA_USD }), await client.read('accounts/{accountNo}', { accountNo: DINA })]
    const rate = { ...USD, usable: true }
    const text = (...args: Parameters<typeof checkDeal>) => checkDeal(...args).map((problem) => `${problem.field}: ${problem.text.en}`)
    expect(text({ from: DINA_USD, to: DINA, amount: '1.000' }, from, to, rate)).toEqual([])
    expect(text({ from: DINA_USD, to: DINA, amount: '1.000,01' }, from, to, rate)).toEqual(['amount: The available balance is US$1.000,00. Enter less or choose another account.'])
    expect(text({ from: DINA_USD, to: DINA, amount: '1' }, from, to, { ...rate, usable: false })).toEqual(['amount: No usable FX rate exists for the business date.'])
    expect(checkDeal({ from: '', to: '', amount: '' }, undefined, undefined, undefined).map(({ field }) => field)).toEqual(['from', 'amount'])
  })
})

describe('a rate', () => {
  it('is read with up to six decimals and never guessed', () => {
    expect(parseRate('16.750,5')).toEqual({ ok: true, value: '16750.500000' })
    expect(tidyRate('16750')).toBe('16.750,00')
    expect(tidyRate('16750,123456')).toBe('16.750,123456')
    expect(['', '16.75', '1,2345678', '0', '1000000000'].map((text) => parseRate(text))).toMatchObject([{ problem: 'EMPTY' }, { problem: 'FORMAT' }, { problem: 'SCALE' }, { problem: 'RANGE' }, { problem: 'RANGE' }])
  })

  it('shows its change with a sign', () => {
    expect(changeText(rateDifference('16750.000000', '16755.000000'))).toBe('\u22125,00')
    expect(changeText(rateDifference('16755.500000', '16755.000000'))).toBe('+0,50')
    expect(changeText(rateDifference('16755.000000', '16755.000000'))).toBe('0,00')
  })

  it('is held against the rate it takes the place of, and says when deals cannot use it', () => {
    const latest = { ...USD, usable: true }
    const of = (rateDate: string) => ({ ...USD, rateDate })
    expect(effectOf(of('2026-01-30'), latest, latest, '2026-01-30', '3')).toEqual({ before: latest, effect: 'REPLACES' })
    expect(effectOf(of('2026-02-02'), latest, undefined, '2026-02-02', '3')).toEqual({ before: latest, effect: 'NEW' })
    expect(effectOf(of('2026-01-29'), latest, of('2026-01-29'), '2026-01-30', '3')).toEqual({ before: of('2026-01-29'), effect: 'CORRECTS' })
    expect(effectOf(of('2026-01-27'), latest, undefined, '2026-01-30', '3')).toEqual({ before: undefined, effect: 'HISTORY' })
    // Three days old is still usable, four days old is not.
    expect(effectOf(of('2026-02-02'), latest, undefined, '2026-02-05', '3').effect).toBe('NEW')
    expect(effectOf(of('2026-02-01'), latest, undefined, '2026-02-05', '3').effect).toBe('TOO_OLD')
  })

  it.each([
    ['2026-02-02', true],
    ['2026-02-01', false],
  ])('promises a rate of %s to deals exactly when the engine takes it', async (rateDate, usable) => {
    const client = createSimClient()
    await closeDays(client, 4)
    client.demo!.actAs('FINANCE01')
    const businessDate = (await client.read('system/business-day', {})).businessDate
    expect(businessDate).toBe('2026-02-05')
    const before = (await client.read('fx/rates', {})).items.find(({ currency }) => currency === 'USD')
    const wanted = { currency: 'USD', rateDate, buy: '16700.000000', mid: '16800.000000', sell: '16900.000000' } as const
    expect(effectOf(wanted, before, undefined, businessDate, '3').effect).toBe(usable ? 'NEW' : 'TOO_OLD')
    const { approvalId } = await must(client, 'FX_RATE_SET', wanted)
    client.demo!.actAs('FINANCE02')
    await must(client, 'APPROVE', { approvalId: approvalId! })
    expect((await client.read('fx/rates', {})).items.find(({ currency }) => currency === 'USD')).toMatchObject({ rateDate, usable })
  })

  it('keeps the order buy, middle, sell and never lies in the future', () => {
    const draft = { currency: 'USD', rateDate: '', buy: '16.700', mid: '16.600', sell: '16.500' }
    expect(checkRate(draft, '2026-01-30').map(({ field }) => field)).toEqual(['buy', 'sell'])
    expect(checkRate({ ...draft, mid: '16.700', sell: '16.700', rateDate: '2026-01-31' }, '2026-01-30').map(({ field }) => field)).toEqual(['rateDate'])
    expect(checkRate({ currency: '', rateDate: '', buy: '', mid: '', sell: '' }, '2026-01-30')).toHaveLength(4)
    expect(rateOf(draft, '2026-01-30')).toEqual({ currency: 'USD', rateDate: '2026-01-30', buy: '16700.000000', mid: '16600.000000', sell: '16500.000000' })
  })

  it('has an axis around its values, while amounts start at zero', () => {
    expect(axisAround([16640, 16750, 16855])).toEqual({ low: 16600, high: 16900, ticks: [16600, 16700, 16800, 16900] })
    expect(axisAround([5]).low).toBeLessThanOrEqual(5)
    expect(axisFromZero([3])).toEqual({ low: 0, high: 4, ticks: [0, 2, 4] })
  })
})

describe('exchange pages', () => {
  it('makes a deal between two accounts of one customer', async () => {
    const client = createSimClient()
    const { user } = openApp('/fx/deal', client)
    await user.type(await screen.findByRole('combobox', { name: 'Debit account' }), DINA_USD)
    await user.keyboard('{Escape}')
    const to = screen.getByRole('combobox', { name: 'Credit account' })
    await waitFor(() => expect(to).toHaveTextContent('001-400-000001, IDR'))
    await user.selectOptions(to, DINA)
    await user.type(screen.getByLabelText('Amount, USD'), '100')
    expect(await screen.findByRole('row', { name: /^Margin of the bank.* \u221210\.000$/ })).toBeVisible()
    await user.keyboard('{Enter}')
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getAllByRole('table')).toHaveLength(2)
    await user.click(dialog.getByRole('button', { name: 'Post deal' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Transaction NX/ })).toBeVisible()
  })

  it('sends a new rate to a second officer, and deals use it after that', async () => {
    const client = createSimClient()
    client.demo!.actAs('FINANCE01')
    const { user } = openApp('/fx/rate', client)
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Currency' }), 'USD')
    await user.type(screen.getByLabelText('Bank buys, IDR'), '16700')
    await user.type(screen.getByLabelText('Middle, IDR'), '16800')
    await user.type(screen.getByLabelText('Bank sells, IDR'), '16900')
    expect(await screen.findByRole('row', { name: 'Middle 16.750,00 16.800,00 +50,00' })).toBeVisible()
    expect(screen.getByText(/USD already has a rate for 30 Jan 2026/)).toBeVisible()
    await user.keyboard('{Enter}')
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send for approval' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Approval request AP/ })).toBeVisible()
    client.demo!.actAs('FINANCE02')
    await must(client, 'APPROVE', { approvalId: 'AP1' })
    client.demo!.actAs('TELLER01')
    expect((await must(client, 'FX_DEAL', { fromAccountNo: DINA_USD, toAccountNo: DINA, foreignAmount: '100.00' })).result).toMatchObject({ idrAmount: '1670000.00' })
  })

  it('says that an approved rate is in force, without a reference it does not have', async () => {
    const client = createSimClient()
    client.demo!.actAs('FINANCE01')
    await must(client, 'FX_RATE_SET', { currency: 'USD', rateDate: '2026-01-30', buy: '16700.000000', mid: '16800.000000', sell: '16900.000000' })
    client.demo!.actAs('FINANCE02')
    const { user } = openApp('/approvals/AP1', client)
    expect(await screen.findByText(/USD already has a rate for 30 Jan 2026/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: /^Approve/ }))
    expect(await screen.findByText('Approved. The change is in force.')).toBeVisible()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    // The rate in use is this one now, so a comparison would show no change.
    expect(screen.queryByRole('columnheader', { name: 'In use now' })).toBeNull()
    expect(screen.getByText('16.800,00')).toBeVisible()
  })

  it('marks a rate that is too old', async () => {
    const client = createSimClient()
    const { items } = await client.read('fx/rates', { date: '2026-02-03' })
    expect(items.every(({ usable }) => !usable)).toBe(true)
  })

  it('says that no deal is possible before an amount is typed', async () => {
    const client = createSimClient()
    await closeDays(client, 3)
    client.demo!.actAs('TELLER01')
    const { user } = openApp('/fx/deal', client)
    await user.type(await screen.findByRole('combobox', { name: 'Debit account' }), DINA_USD)
    await user.keyboard('{Escape}')
    expect(await screen.findByText('The newest USD rate is dated 30 Jan 2026 and can no longer be used. A deal has to wait until finance sets a new rate.')).toBeVisible()
  })
})
