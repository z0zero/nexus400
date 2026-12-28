import { screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { openApp } from '../support/app'

it('tells the visitor once that the bank of an earlier version was dropped', async () => {
  sessionStorage.setItem('nexus400.snapshot', JSON.stringify({ version: 1, value: '{"format":"nexus400-simulation-1"}' }))
  const { user } = openApp('/journal')
  const notice = await screen.findByRole('group', { name: 'The sandbox started again from its first business day' })
  await user.click(within(notice).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(notice).not.toBeInTheDocument())
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
})

it('warns before the first entry that a browser without storage forgets the bank', async () => {
  const refused = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
    throw new DOMException('denied', 'SecurityError')
  })
  try {
    openApp('/journal')
    const notice = await screen.findByRole('group', { name: 'This browser keeps nothing for this site' })
    expect(within(notice).queryByRole('button')).toBeNull()
  } finally {
    refused.mockRestore()
  }
})
