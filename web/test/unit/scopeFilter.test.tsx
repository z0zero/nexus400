import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { openApp } from '../support/app'
import { whole } from '../support/whole'
import { createSimClient } from '@/data/sim-client'

const openLedger = async (path: string) => {
  const client = createSimClient()
  client.demo!.actAs('FINANCE01')
  const app = openApp(path, client)
  return { ...app, client }
}

describe('filters of the books', () => {
  it('keeps the focus in a date that is typed digit by digit', async () => {
    await openLedger('/ledger/2010')
    const from = await screen.findByLabelText('From')
    from.focus()
    // What a browser reports after the first digit of the day 30.
    fireEvent.change(from, { target: { value: '2026-01-03' } })
    await waitFor(() => expect(location.hash).toContain('from=2026-01-03'))
    expect(screen.getByLabelText('From')).toBe(from)
    expect(from).toHaveFocus()
  })

  it('says why a date outside the period is not taken', async () => {
    await openLedger('/ledger/2010?from=2026-01-05&to=2026-01-20')
    const from = await screen.findByLabelText('From')
    fireEvent.focus(from)
    fireEvent.change(from, { target: { value: '2026-01-25' } })
    expect(location.hash).toContain('from=2026-01-05')
    fireEvent.blur(from)
    expect(from).toHaveValue('2026-01-05')
    expect(await screen.findByText(whole('Choose a date up to 20 Jan 2026. The page still shows 5 Jan 2026.'))).toBeVisible()
  })

  it('goes back to the default when the date is emptied', async () => {
    await openLedger('/ledger/2010?from=2026-01-05')
    const from = await screen.findByLabelText('From')
    fireEvent.change(from, { target: { value: '' } })
    expect(location.hash).toContain('from=2026-01-05')
    fireEvent.blur(from)
    await waitFor(() => expect(from).toHaveValue('2026-01-01'))
    expect(location.hash).not.toContain('from=')
  })

  it.each([
    ['/ledger/2010?from=2026-01-29&to=2026-01-20', 'Movement', '1 Jan 2026 to 20 Jan 2026'],
    ['/reports/balance-sheet?date=2027-01-01', 'Balance sheet', '30 Jan 2026, all branches'],
    ['/reports/cash?date=2026-02-30&branch=009', 'Cash position', '30 Jan 2026, all branches'],
  ])('shows the default for what the books cannot answer in %s', async (path, heading, scope) => {
    await openLedger(path)
    await screen.findByRole('heading', { name: heading })
    expect(await screen.findByText(whole(scope))).toBeVisible()
  })

  it('claims no balanced books on a date without books', async () => {
    await openLedger('/ledger?date=2026-01-10')
    expect(await screen.findByText('No GL has a balance on this date')).toBeVisible()
    expect(screen.queryByText('Every branch balances in every currency.')).not.toBeInTheDocument()
  })

  it('turns to the last page when the address names a later one', async () => {
    await openLedger('/ledger/2010?page=99')
    expect((await screen.findAllByRole('link', { name: /^NX/ })).length).toBeGreaterThan(0)
    expect(location.hash).not.toContain('page=99')
  })
})
