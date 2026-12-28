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
