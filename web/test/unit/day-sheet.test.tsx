import { screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { formatDate } from '@/lib/format'
import { openApp } from '../support/app'
import { closeDays, must } from '../support/history'

const transfer = { fromAccountNo: '001400000001', toAccountNo: '001400000002' }

it('draws the journals per day once there are days to compare, with exact values in its table', async () => {
  const client = createSimClient()
  const first = openApp('/', client)
  await screen.findByRole('heading', { name: 'Position' })
  expect(screen.queryByRole('heading', { name: 'Journals per day' })).not.toBeInTheDocument()
  first.unmount()

  await closeDays(client, 3, (day) => must(client, 'TRANSFER_INTERNAL', { ...transfer, amount: `${day + 1}25000.00` }))
  openApp('/', client)
  const volume = within((await screen.findByRole('heading', { name: 'Journals per day' })).closest('section')!)
  const days = (await client.read('overview', { branch: '001' })).dailyVolume
  expect(days).toHaveLength(4)
  for (const { journalCount } of days) expect(volume.getAllByRole('cell', { name: String(journalCount), hidden: true }).length).toBeGreaterThan(0)
  expect(volume.getByRole('slider')).toHaveAttribute('aria-valuetext', `${formatDate(days.at(-1)!.businessDate, 'en')}: Journals ${days.at(-1)!.journalCount}`)
  expect(client.demo!.storage.get()).toBe('SAVED')
})

it('lists only requests of the chosen branch, and says how many others wait and who sees them', async () => {
  const client = createSimClient()
  await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '001400000002', amount: '60000000.00' })
  client.demo!.actAs('CSR01')
  await must(client, 'ACCOUNT_RESTRICT', { accountNo: '001400000002', restriction: 'DEBIT', reason: 'Lost card reported' })
  client.demo!.actAs('ADMIN01')
  await must(client, 'PARAMETER_UPDATE', { key: 'risk.velocity.count', value: '5', reason: 'Tighter watch' })
  const action = async () => within((await screen.findByRole('heading', { name: 'Needs action' })).closest('section')!)

  client.demo!.actAs('TELLER01')
  const teller = openApp('/', client)
  expect(await (await action()).findByText('1 more request waits for approval. Only the people who approve see it.')).toBeInTheDocument()
  expect((await action()).getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['AP1'])
  teller.unmount()

  client.demo!.actAs('BRMGR01')
  const { user } = openApp('/', client)
  expect(await (await action()).findByRole('link', { name: 'AP2' })).toBeInTheDocument()
  expect((await action()).getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['AP2', 'AP1'])
  await user.click(screen.getByText('All branches'))
  expect(await (await action()).findByRole('link', { name: 'AP3' })).toBeInTheDocument()
})
