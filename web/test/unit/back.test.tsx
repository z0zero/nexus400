import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { openApp } from '../support/app'

describe('the way back', () => {
  it('returns through the links of a drill-down, one page for each press of F12', async () => {
    const client = createSimClient()
    client.demo!.actAs('FINANCE01')
    const { user } = openApp('/ledger', client)
    await user.click((await screen.findAllByRole('link', { name: /^2010/ }))[0]!)
    await user.click((await screen.findAllByRole('link', { name: 'NX40001' }))[0]!)
    expect(await screen.findByRole('heading', { level: 1, name: 'Transaction NX40001' })).toBeVisible()
    await user.keyboard('{F12}')
    expect(await screen.findByRole('heading', { level: 1, name: /^2010/ })).toBeVisible()
    await user.keyboard('{F12}')
    expect(await screen.findByRole('heading', { level: 1, name: 'General ledger' })).toBeVisible()
    expect(window.location.hash).toBe('#/ledger')
  })

  it('does not count a filter as a page', async () => {
    const client = createSimClient()
    client.demo!.actAs('FINANCE01')
    const { user } = openApp('/reports', client)
    await user.click(await screen.findByRole('link', { name: 'Cash position' }))
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Branch' }), '001')
    await waitFor(() => expect(window.location.hash).toContain('branch=001'))
    await user.keyboard('{F12}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Reports' })).toBeVisible()
  })
})
