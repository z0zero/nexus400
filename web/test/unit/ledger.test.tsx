import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { balanceIn, closingOf, GL_ACCOUNTS, ledgerPath, readBranchBooks } from '@/data/books'
import { readAll } from '@/data/collect'
import { createSimClient } from '@/data/sim-client'
import { checkEntry, closedReason, emptyLine, entryLines, fieldOf, payloadLines, proofRows, totalsOf, type EntryLineDraft } from '@/pages/ledger/rules'
import { openApp, setWidth } from '../support/app'
import { closeDays, must } from '../support/history'
import { posted, previewed } from '../support/lines'

const line = (gl: string, side: 'debit' | 'credit', amount: string, branch = '000', currency = 'IDR'): EntryLineDraft => ({ ...emptyLine(branch), gl, currency, [side]: amount })
const finance = () => {
  const client = createSimClient()
  client.demo!.actAs('FINANCE01')
  return client
}

describe('the trial balance', () => {
  it('has the balances of the seed, and every branch balances on its own', async () => {
    const client = finance()
    const books = await readBranchBooks(client, {})
    expect(books.map(({ branch }) => branch)).toEqual(['000', '001', '002', '003'])
    expect(books.flatMap(({ totals }) => totals).every(({ difference }) => difference === '0.00')).toBe(true)
    const bank = await client.read('gl/trial-balance', {})
    // 8,510,000,000 opened, 100,000,000 went to the till of teller 1
    expect(bank.rows.find(({ gl, currency }) => gl === '1010' && currency === 'IDR')).toMatchObject({ opening: '8510000000.00', creditTotal: '100000000.00', closingDebit: '8410000000.00' })
    expect(bank.totals.find(({ currency }) => currency === 'IDR')).toMatchObject({ closingDebit: '101522024932.00', closingCredit: '101522024932.00' })
    // The vaults of the branches add up to the vault of the bank.
    const vaults = books.reduce((sum, { branch }) => sum + balanceIn(books, branch!, '1010', 'IDR'), 0n)
    expect(vaults).toBe(841_000_000_000n)
    expect(vaults).toBe(closingOf(bank.rows.find(({ gl, currency }) => gl === '1010' && currency === 'IDR')!))
  })

  it('leads to the lines behind a figure', () => {
    expect(ledgerPath('2010')).toBe('/ledger/2010')
    expect(ledgerPath('2010', { currency: 'IDR', branch: '001', from: '2026-01-01', to: '2026-01-30' })).toBe('/ledger/2010?branch=001&from=2026-01-01&to=2026-01-30')
    expect(ledgerPath('1310', { currency: 'USD' })).toBe('/ledger/1310?currency=USD')
  })

  it('reads every page of a long list', async () => {
    const client = finance()
    const lines = await readAll(client, 'gl/ledger/{gl}', { gl: '2010', from: '2026-01-01', to: '2026-01-30' })
    const { total } = await client.read('gl/ledger/{gl}', { gl: '2010', from: '2026-01-01', to: '2026-01-30', page: 0, size: 1 })
    expect(lines).toHaveLength(total)
    expect(new Set(lines.map(({ reference, lineNo }) => `${reference}-${lineNo}`)).size).toBe(total)
  })
})

describe('a manual journal', () => {
  it('explains every GL that takes none, and only those', async () => {
    for (const { code, manual } of GL_ACCOUNTS) expect(closedReason(code) === undefined, code).toBe(manual)
    const client = finance()
    for (const { code, manual } of GL_ACCOUNTS) {
      const outcome = await client.command('GL_JOURNAL', { narrative: 'Check', lines: [{ branch: '001', gl: code, currency: 'IDR', drCr: 'D', amount: '1.00' }, { branch: '001', gl: '1130', currency: 'IDR', drCr: 'C', amount: '1.00' }] }, { requestKey: `closed-gl-${code}`, channel: 'TELLER' })
      expect(outcome.kind === 'RESULT' && outcome.result.error?.symbol, code).toBe(manual ? undefined : 'GL_ACCOUNT_INVALID')
    }
  })

  it('adds up per currency and names the difference', () => {
    const lines = [line('2200', 'debit', '1.500.000'), line('1130', 'credit', '1.400.000'), line('1010', 'debit', '20', '001', 'USD'), emptyLine('000')]
    expect(totalsOf(lines)).toEqual([
      { currency: 'IDR', debit: '1500000.00', credit: '1400000.00', difference: '100000.00' },
      { currency: 'USD', debit: '20.00', credit: '0.00', difference: '20.00' },
    ])
    const problems = checkEntry({ narrative: 'Tax', lines }, [])
    expect(problems.map(({ field }) => field)).toEqual([fieldOf(1, 'credit'), fieldOf(2, 'credit')])
    expect(problems[0]!.text.en).toBe('IDR does not balance. The difference is Rp100.000.')
  })

  it('names what is missing in the order of the page', () => {
    expect(checkEntry({ narrative: ' ', lines: [emptyLine('000'), emptyLine('000')] }, []).map(({ text }) => text.en)).toEqual(['Enter a reason.', 'Enter at least two lines.'])
    const lines = [line('', 'debit', '5'), line('5010', 'credit', ''), line('1130', 'credit', '1,5')]
    expect(checkEntry({ narrative: 'x'.repeat(141), lines }, []).map(({ text }) => text.en)).toEqual([
      'Shorten the reason to 140 characters.',
      'Line 1: choose a GL account.',
      'Line 2: GL 5010 is posted by the system only.',
      'Line 2: enter a debit or a credit.',
      expect.stringMatching(/^Line 3: /),
    ])
  })

  it('never takes more cash out of a vault than it holds, as the engine rules', async () => {
    const client = finance()
    const books = await readBranchBooks(client, {})
    const held = balanceIn(books, '001', '1010', 'IDR')
    const text = (minor: bigint) => `${minor / 100n}`
    const enough = [line('5900', 'debit', text(held), '001'), line('1010', 'credit', text(held), '001')]
    const short = [line('5900', 'debit', text(held + 100n), '001'), line('1010', 'credit', text(held + 100n), '001')]
    // A debit to the same vault counts against the credit.
    const netted = [line('5900', 'debit', text(held), '001'), line('1010', 'debit', '1', '001'), line('1010', 'credit', text(held + 100n), '001')]
    const send = (lines: EntryLineDraft[], key: string) => client.command('GL_JOURNAL', { narrative: 'Cash', lines: payloadLines(lines) }, { requestKey: `vault-journal-${key}`, channel: 'TELLER' })
    expect(checkEntry({ narrative: 'Cash', lines: enough }, books)).toEqual([])
    expect(await send(enough, 'enough')).toMatchObject({ result: { status: 'PENDING_APPROVAL' } })
    expect(checkEntry({ narrative: 'Cash', lines: short }, books)).toMatchObject([{ field: fieldOf(1, 'credit') }])
    expect(await send(short, 'short')).toMatchObject({ result: { error: { symbol: 'VAULT_INSUFFICIENT_CASH' } } })
    expect(checkEntry({ narrative: 'Cash', lines: netted }, books)).toEqual([])
    expect(await send(netted, 'netted')).toMatchObject({ result: { status: 'PENDING_APPROVAL' } })
  })

  it('is previewed as it posts, with the lines between the branches', async () => {
    const client = finance()
    const payload = payloadLines([line('5900', 'debit', '2.500.000', '001'), line('5900', 'debit', '1.000.000', '002'), line('1130', 'credit', '3.500.000', '001'), emptyLine('000')])
    const { approvalId } = await must(client, 'GL_JOURNAL', { narrative: 'Building maintenance', lines: payload })
    client.demo!.actAs('FINANCE02')
    const { reference } = await must(client, 'APPROVE', { approvalId: approvalId! })
    const lines = await posted(client, reference)
    expect(previewed(entryLines(payload))).toEqual(lines)
    expect(lines.slice(3)).toEqual(['D 000 1900 3500000.00', 'C 001 1900 2500000.00', 'C 002 1900 1000000.00'])
  })
})

describe('the proof', () => {
  it('counts the branches that balance and names the ones that do not', async () => {
    const client = finance()
    const read = (branch?: string) => client.read('gl/trial-balance', { businessDate: undefined, branch })
    const [book, bandung, jakarta] = [await read(), await read('001'), await read('002')]
    const off = { ...jakarta, balanced: false, totals: jakarta.totals.map((total) => (total.currency === 'IDR' ? { ...total, difference: '100.00' } : total)) }
    const shown = proofRows(book, [bandung, off]).map(({ total, branch, checked, balanced }) => [total.currency, branch, checked, balanced])
    expect(shown.slice(0, 3)).toEqual([['IDR', null, 2, 1], ['IDR', '002', 0, 0], ['USD', null, 2, 2]])
    expect(proofRows(bandung, []).every(({ checked }) => checked === 0)).toBe(true)
  })

  it('has one row for each currency', async () => {
    openApp('/ledger', finance())
    const table = await screen.findByRole('table', { name: 'Debits against credits per currency' })
    expect(await within(table).findByText('Balanced, 4 of 4 branches')).toBeInTheDocument()
    expect(within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0]!.textContent)).toEqual(['IDR', 'USD', 'SGD', 'EUR'])
  })
})

describe('the ledger pages', () => {
  it('open the lines of an account from the trial balance', async () => {
    const client = finance()
    const { user } = await openApp('/ledger', client)
    const table = await screen.findByRole('table', { name: 'GL accounts in IDR' })
    await user.click(within(table).getByRole('link', { name: /2020/ }))
    expect(await screen.findByRole('heading', { level: 1, name: /^2020/ })).toBeInTheDocument()
    expect(window.location.hash).toBe('#/ledger/2020?from=2026-01-01&to=2026-01-30')
    expect((await screen.findAllByText('879.300.000')).length).toBeGreaterThan(0)
  })

  it('put the closing balance first on a phone, and every total under its own column', async () => {
    setWidth(390)
    openApp('/ledger', finance())
    const table = await screen.findByRole('table', { name: 'GL accounts in IDR' })
    expect(within(table).getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['GL account', 'Closing', 'Opening', 'Debits', 'Credits'])
    expect(within(table).getByRole('row', { name: /^2020/ })).toHaveTextContent('879.300.000 C')
    const cells = within(within(table).getByRole('row', { name: /^Total/ })).getAllByRole('cell')
    expect(cells.map(({ textContent }) => textContent)).toEqual(['101.522.024.932 D101.522.024.932 C', '', '105.200.000', '105.200.000'])
  })

  it('start an entry that recurs without touching a reason already typed', async () => {
    const { user } = openApp('/ledger/entry', finance())
    const reason = await screen.findByRole('textbox', { name: 'Reason' })
    await user.type(reason, 'Tax of January')
    await user.click(screen.getByRole('button', { name: 'Tax remittance' }))
    expect(reason).toHaveValue('Tax of January')
    expect(screen.getAllByRole('combobox', { name: 'GL account' }).map((select) => (select as HTMLSelectElement).value)).toEqual(['2200', '1130'])
  })

  it('hold a stored balance beside the ledger of the same date', async () => {
    const client = createSimClient()
    await closeDays(client, 1)
    client.demo!.actAs('FINANCE01')
    await openApp('/ledger/snapshots', client)
    expect(await screen.findByRole('table', { name: 'Stored balances in IDR' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByText(/2026/).length).toBeGreaterThan(0))
  })

  it('mark only the stored balances that moved since, on a phone too', async () => {
    const client = createSimClient()
    await closeDays(client, 1)
    client.demo!.actAs('FINANCE01')
    const row = async (name: RegExp) => within(await screen.findByRole('table', { name: 'Stored balances in IDR' })).getByRole('row', { name })
    const desk = openApp('/ledger/snapshots', client)
    expect(within(await row(/^1010 Vault cash\s*Bandung/)).getAllByRole('cell').at(-1)).toBeEmptyDOMElement()
    const moved = within(await row(/^2100 Interest payable\s*Bandung/)).getAllByRole('cell').at(-1)!.textContent
    expect(moved).toMatch(/^[\d.]+ D$/)
    desk.unmount()
    setWidth(390)
    openApp('/ledger/snapshots', client)
    expect(await row(/^1010 Vault cash\s*Bandung/)).not.toHaveTextContent('Posted since')
    expect(await row(/^2100 Interest payable\s*Bandung/)).toHaveTextContent(`Posted since ${moved}`)
  })

  it('say on a phone whose line it is and what balance it left', async () => {
    setWidth(390)
    openApp('/ledger/2010?branch=001', finance())
    const [first] = within(await screen.findByRole('list', { name: 'Lines' })).getAllByRole('button')
    expect(first).toHaveTextContent(/Balance [\d.]+ C/)
    await waitFor(() => expect(first).toHaveTextContent(/\d{3}-\d{3}-\d{6}/))
  })
})

describe('the journal on a phone', () => {
  it('names the status only where a journal no longer counts', async () => {
    setWidth(390)
    const client = createSimClient()
    const { approvalId } = await must(client, 'REVERSAL', { reference: 'NX40018', reason: 'Wrong beneficiary' })
    client.demo!.actAs('HEADTLR01')
    await must(client, 'APPROVE', { approvalId: approvalId! })
    openApp('/journal', client)
    const rows = within(await screen.findByRole('list', { name: 'Journals' })).getAllByRole('button')
    expect(rows.filter(({ textContent }) => textContent?.includes('Posted'))).toEqual([])
    const reversed = rows.filter(({ textContent }) => textContent?.includes('Reversed'))
    expect(reversed).toHaveLength(1)
    expect(reversed[0]).toHaveTextContent('NX40018')
  })
})
