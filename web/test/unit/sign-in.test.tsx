import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { openApp } from '../support/app'
import { must } from '../support/history'
import { proxyPage, refusal, reply } from '../support/reply'
import { openServer, PASSWORD } from '../support/server'

const heading = (name: string) => screen.findByRole('heading', { level: 1, name })

function open(path = '/', server = openServer()) {
  const app = openApp(path, server.client)
  const signIn = async (userId: string, password = PASSWORD) => {
    const field = await screen.findByLabelText('User')
    await app.user.clear(field)
    await app.user.type(field, userId)
    await app.user.type(screen.getByLabelText('Password'), `${password}{Enter}`)
  }
  const openSession = async () => app.user.click(await screen.findByRole('button', { name: /Open session$/ }))
  return { ...app, server, signIn, openSession }
}

describe('the sign-in page', () => {
  it('names the engine before anybody is in, and shows no bank behind it', async () => {
    open('/customers')
    expect(await heading('Sign in')).toBeInTheDocument()
    expect((await screen.findAllByText('Java reference')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/simulation/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByText('SVCCHNL')).not.toBeInTheDocument()
  })

  it('says what is missing and takes the focus there', async () => {
    const { user } = open()
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(screen.getAllByText('Enter your user, for example TELLER01.').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: /TELLER01/ }))
    expect(screen.getByLabelText('User')).toHaveValue('TELLER01')
    expect(screen.getByLabelText('Password')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByLabelText('Password')).toHaveFocus()
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/Enter your password\./)
  })

  it('forgets a wrong password, then opens the page that was asked for', async () => {
    const { signIn } = open('/customers')
    await signIn('TELLER01', 'guessed')
    expect(await screen.findByText('User and password do not match.')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.getByLabelText('Password')).toHaveFocus()
    await signIn('teller01')
    expect(await heading('Customers')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Signed in as Arif Setiadi, Teller. Open session' })).toBeInTheDocument()
  })

  it('names a server that is away and asks again on request', async () => {
    const server = openServer()
    server.away = true
    const { user, signIn } = open('/', server)
    expect(await screen.findByText(/This page never changes to the browser simulation by itself/)).toBeInTheDocument()
    await signIn('TELLER01')
    expect(await screen.findByText('The server does not answer. Start it, then sign in again.')).toBeInTheDocument()
    server.away = false
    await user.click(screen.getByRole('button', { name: 'Ask again' }))
    expect((await screen.findAllByText('Java reference')).length).toBeGreaterThan(0)
  })
})

describe('a session', () => {
  it('shows whose it is and what answers, and ends on request', async () => {
    const { user, signIn, openSession } = open()
    await signIn('HEADTLR01')
    await openSession()
    const dialog = within(await screen.findByRole('dialog', { name: 'Session' }))
    expect(await dialog.findByText('PostgreSQL 17.2')).toBeInTheDocument()
    expect(dialog.getByText('None connected. Native verification pending.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Sign out' }))
    expect(await heading('Sign in')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('that ended keeps a half filled form for the same person', async () => {
    const { user, server, signIn } = open('/customers/new')
    await signIn('CSR01')
    await user.type(await screen.findByLabelText('Full name'), 'Synthetic Person')
    server.endSessions()
    await user.keyboard('{F5}')
    expect(await screen.findByText('Your session has ended')).toBeInTheDocument()
    expect(screen.getByLabelText('User')).toHaveValue('CSR01')
    expect(screen.getByLabelText('Password')).toHaveFocus()
    expect(screen.getByLabelText('Full name')).not.toBeVisible()
    await user.type(screen.getByLabelText('Password'), `${PASSWORD}{Enter}`)
    await waitFor(() => expect(screen.getByLabelText('Full name')).toBeVisible())
    expect(screen.getByLabelText('Full name')).toHaveValue('Synthetic Person')
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('that ended shows nothing of it to somebody else', async () => {
    const { user, server, signIn } = open('/customers/new')
    await signIn('CSR01')
    await user.type(await screen.findByLabelText('Full name'), 'Synthetic Person')
    server.endSessions()
    await user.keyboard('{F5}')
    await screen.findByText('Your session has ended')
    await signIn('TELLER01')
    expect(await heading('Day sheet')).toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain('Synthetic Person')
  })

  it('of an administrator resets the sandbox, and says when that failed', async () => {
    const { user, server, signIn } = open()
    await signIn('ADMIN01')
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    server.reset = proxyPage(502)
    await user.click(await screen.findByRole('button', { name: 'Reset sandbox data' }))
    await user.click(await screen.findByRole('button', { name: 'Reset now' }))
    expect(await screen.findByText('The sandbox was not reset, or its answer was lost. Try again.')).toBeInTheDocument()
    server.reset = reply(503, refusal('CONCURRENCY_EXHAUSTED'))
    await user.click(await screen.findByRole('button', { name: 'Reset now' }))
    expect(await screen.findByText('NXB1203')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('The sandbox was not reset, because other work is still running. Try again when it has ended. NXB1203')
    // It broke, and nobody can say whether before the end of the reset or after it.
    server.reset = reply(500, refusal('INTERNAL_ERROR'))
    await user.click(await screen.findByRole('button', { name: 'Reset now' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The sandbox was not reset, or its answer was lost. Try again.'))
    server.reset = undefined
    await user.click(await screen.findByRole('button', { name: 'Reset now' }))
    expect(await screen.findByText('Sandbox data is back to the start.')).toBeInTheDocument()
  })
})

it('says what somebody else changed instead of the time of the refresh, and never claims one that failed', async () => {
  const { user, server, signIn } = open('/approvals/AP1')
  await must(server.bank, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' })
  await must(server.bank, 'REVERSAL', { reference: 'NX40019', reason: 'Wrong beneficiary' })
  await signIn('TELLER01')
  expect(await screen.findByText('Awaiting approval. Nothing is posted yet.')).toBeInTheDocument()
  await user.keyboard('{F5}')
  expect(await screen.findByText(/^Refreshed at/)).toBeInTheDocument()
  server.bank.demo!.actAs('HEADTLR01')
  await must(server.bank, 'APPROVE', { approvalId: 'AP1' })
  await user.keyboard('{F5}')
  expect(await screen.findByText('Approved and posted by Yusuf Hamdani. Reference NX40020.')).toBeInTheDocument()
  expect(screen.queryByText(/^Refreshed at/)).not.toBeInTheDocument()
  server.away = true
  await user.keyboard('{F5}')
  expect(await screen.findByText('Not refreshed. Figures on this page may be old.')).toBeInTheDocument()
  server.away = false
  await user.keyboard('{F5}')
  expect(await screen.findByText(/^Refreshed at/)).toBeInTheDocument()
})

describe('the native engine', () => {
  it('without its service says so on every page and nothing else answers', async () => {
    const server = openServer()
    server.mode = 'NATIVE'
    server.native = { ...server.native, state: 'UNREACHABLE', detail: 'Connection refused' }
    const { signIn } = open('/customers', server)
    expect((await screen.findAllByText('Native IBM i')).length).toBeGreaterThan(0)
    await signIn('TELLER01')
    const notice = within((await screen.findByText('The IBM i does not answer')).closest('[role=status]') as HTMLElement)
    expect(notice.getByText('Connection refused')).toBeInTheDocument()
    expect(notice.getByText(/Native verification pending/)).toBeInTheDocument()
    expect(screen.queryByText(/simulation/i)).not.toBeInTheDocument()
  })

  it('that answers instead of the reference ends the session and says so', async () => {
    const { user, server, signIn } = open()
    await signIn('TELLER01')
    await heading('Day sheet')
    server.mode = 'NATIVE'
    await user.keyboard('{F5}')
    expect(await screen.findByText('Another engine answers now')).toBeInTheDocument()
  })
})
