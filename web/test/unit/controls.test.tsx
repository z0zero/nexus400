import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { usePageMessage, usePrimaryAction } from '@/lib/dock'
import { listenForKeys, useKeys } from '@/lib/keys'
import { AccountCombobox } from '@/ui/AccountCombobox'
import { Bars } from '@/ui/charts/Plot'
import { Dialog } from '@/ui/Dialog'
import { Dock } from '@/ui/Dock'
import { ErrorSummary } from '@/ui/ErrorSummary'
import { MoneyInput } from '@/ui/MoneyInput'
import { mount, openApp } from '../support/app'

function Accounts({ except = '' }: { except?: string }) {
  const [value, setValue] = useState('')
  return (
    <>
      <label htmlFor="account">Account</label>
      <AccountCombobox id="account" label="Account" value={value} except={except} onChange={setValue} />
    </>
  )
}

describe('account combobox', () => {
  const field = () => screen.getByRole('combobox', { name: 'Account' })

  it('finds a customer by name and takes the highlighted account with Enter', async () => {
    const { user } = mount(<Accounts />)
    await user.type(field(), 'raka')
    await waitFor(() => expect(screen.getAllByRole('option').every((option) => option.textContent.includes('Raka Putra'))).toBe(true))
    const option = screen.getAllByRole('option')[0]!
    expect(field()).toHaveAttribute('aria-expanded', 'true')
    expect(field()).toHaveAttribute('aria-activedescendant', option.id)
    expect(field()).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(field()).toHaveValue('001-400-000002')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('waits with Enter until the list belongs to the name', async () => {
    const { user } = mount(<Accounts />)
    await user.click(field())
    fireEvent.change(field(), { target: { value: 'raka' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    // Not the first of all accounts, which the list still showed.
    expect(field()).toHaveValue('raka')
    await waitFor(() => expect(field()).toHaveAttribute('aria-activedescendant'))
    await user.keyboard('{Enter}')
    expect(field()).toHaveValue('001-400-000002')
  })

  it('highlights nothing for a number, so that Enter goes on with the form', async () => {
    const { user } = mount(<Accounts />)
    await user.type(field(), '001-400-000001')
    await screen.findAllByRole('option')
    expect(field()).not.toHaveAttribute('aria-activedescendant')
  })

  it('opens the whole list with F4 and moves around its ends', async () => {
    const { user } = mount(<Accounts />)
    await user.click(field())
    await user.keyboard('{F4}')
    const options = await screen.findAllByRole('option')
    expect(options.length).toBeGreaterThan(5)
    await user.keyboard('{ArrowUp}')
    expect(field()).toHaveAttribute('aria-activedescendant', options.at(-1)!.id)
    await user.keyboard('{ArrowDown}')
    expect(field()).toHaveAttribute('aria-activedescendant', options[0]!.id)
  })

  it('closes with Escape and keeps the text', async () => {
    const { user } = mount(<Accounts />)
    await user.type(field(), 'dina')
    await screen.findAllByRole('option')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(field()).toHaveValue('dina')
  })

  it('leaves out the account of the other side and loan or deposit accounts', async () => {
    const { user } = mount(<Accounts except="001-400-000001" />)
    await user.type(field(), 'dina')
    const list = await screen.findByRole('listbox')
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(1))
    expect(list).toHaveTextContent('001-420-000001')
  })
})

describe('dialog', () => {
  function Example() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open && (
          <Dialog title="Check" onClose={() => setOpen(false)}>
            <button>Inside</button>
          </Dialog>
        )}
      </>
    )
  }

  it('starts on the heading and returns the focus to its opener', async () => {
    const stop = listenForKeys()
    const user = userEvent.setup()
    render(<Example />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('heading', { name: 'Check' })).toHaveFocus()
    await user.keyboard('{F12}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
    stop()
  })

  it('gives the focus to the page heading when the command removed its opener', async () => {
    const Vanishing = () => {
      const [state, setState] = useState<'ready' | 'open' | 'gone'>('ready')
      return (
        <>
          <h1 tabIndex={-1} data-page-title>
            Account
          </h1>
          {state !== 'gone' && <button onClick={() => setState('open')}>Close number</button>}
          {state === 'open' && (
            <Dialog title="Close number" onClose={() => setState('gone')}>
              Refuses payments from now on.
            </Dialog>
          )}
        </>
      )
    }
    const { user } = mount(<Vanishing />)
    await user.click(screen.getByRole('button', { name: 'Close number' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('heading', { name: 'Account' })).toHaveFocus()
  })

  it('cannot be closed while a request is open', async () => {
    const close = vi.fn()
    const user = userEvent.setup()
    render(
      <Dialog title="Sending" onClose={close} locked>
        text
      </Dialog>,
    )
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(close).not.toHaveBeenCalled()
  })
})

describe('arrival on a page', () => {
  it('moves the focus to the heading, also on the way back to the page a visit started with', async () => {
    const { user } = openApp('/deposits')
    await screen.findByRole('heading', { level: 1, name: 'Term deposits' })
    await screen.findByRole('table', { name: 'Deposits' })
    expect(document.body).toHaveFocus()
    await user.keyboard('{F6}')
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Place term deposit' })).toHaveFocus())
    window.location.hash = '/deposits'
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Term deposits' })).toHaveFocus())
  })
})

describe('key bar', () => {
  function Example({ run, submit }: { run: () => void; submit: () => void }) {
    useKeys([
      { key: 'F12', label: 'Cancel', run },
      { key: 'F4', label: 'Prompt', run },
    ])
    usePageMessage({ text: 'Ready' })
    usePrimaryAction({ label: 'Review', form: 'example' })
    return (
      <>
        <form
          id="example"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <input aria-label="Field" />
        </form>
        <Dock />
      </>
    )
  }

  it('offers every key as a button, runs it from the keyboard and keeps the focus in the field', async () => {
    const [run, submit] = [vi.fn(), vi.fn()]
    const stop = listenForKeys()
    const user = userEvent.setup()
    render(<Example run={run} submit={submit} />)
    const keys = screen.getAllByRole('button').filter((button) => /^F\d/.test(button.textContent))
    expect(keys.map((button) => button.textContent)).toEqual(['F4Prompt', 'F12Cancel'])
    expect(screen.getByRole('status')).toHaveTextContent('Ready')
    await user.click(screen.getByLabelText('Field'))
    await user.keyboard('{F4}')
    await user.click(screen.getByRole('button', { name: /F4/ }))
    expect(run).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('Field')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(run).toHaveBeenCalledTimes(3)
    await user.click(screen.getByRole('button', { name: /Review/ }))
    expect(submit).toHaveBeenCalledTimes(1)
    stop()
  })
})

describe('entry helpers', () => {
  it('groups an amount after typing and leaves unclear text alone', async () => {
    function Amount() {
      const [value, setValue] = useState('')
      return <MoneyInput id="amount" aria-label="Amount" currency="IDR" value={value} onChange={setValue} />
    }
    const user = userEvent.setup()
    render(<Amount />)
    const field = screen.getByLabelText('Amount')
    await user.type(field, '1250000')
    await user.tab()
    expect(field).toHaveValue('1.250.000')
    await user.clear(field)
    await user.type(field, '500,000')
    await user.tab()
    expect(field).toHaveValue('500,000')
  })

  it('takes the focus for several errors and leads to each field', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<ErrorSummary attempt={0} errors={[]} />)
    const errors = [
      { field: 'one', text: 'Choose an account.' },
      { field: 'two', text: 'Enter an amount.' },
    ]
    rerender(
      <>
        <ErrorSummary attempt={1} errors={errors} />
        <input id="one" />
        <input id="two" aria-label="Two" />
      </>,
    )
    expect(document.activeElement).toHaveTextContent('Choose an account.')
    await user.click(screen.getByText('Enter an amount.'))
    expect(screen.getByLabelText('Two')).toHaveFocus()
  })
})

it('prints the exact values of a chart in a table', () => {
  render(<Bars label="Volume" unit="IDR million" categoryHeader="Date" categories={['29 Jan', '30 Jan', '2 Feb']} series={[{ id: 'a', label: 'Value', colour: 'red', values: [1, 2.5, 0], texts: ['1.000.000', '2.500.000', '0'] }]} />)
  const table = screen.getByRole('table', { hidden: true })
  expect(within(table).getAllByRole('row', { hidden: true }).map((row) => row.textContent)).toEqual(['DateValue', '29 Jan1.000.000', '30 Jan2.500.000', '2 Feb0'])
  expect(document.querySelectorAll('svg path')).toHaveLength(2)
  const reader = screen.getByRole('slider', { name: 'Volume' })
  expect(reader).toHaveAttribute('aria-valuetext', '2 Feb: Value 0')
  fireEvent.keyDown(reader, { key: 'ArrowLeft' })
  expect(reader).toHaveAttribute('aria-valuetext', '30 Jan: Value 2.500.000')
  fireEvent.keyDown(reader, { key: 'Home' })
  expect(reader).toHaveAttribute('aria-valuetext', '29 Jan: Value 1.000.000')
})
