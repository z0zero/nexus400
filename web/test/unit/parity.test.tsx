import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NormalisedState } from '@/engine'
import { compareOutcomes, outcomeOf } from '@/pages/parity/compare'
import { PARTS, rowsOf } from '@/pages/parity/document'
import * as evidence from '@/pages/parity/evidence'
import type { Evidence, EvidenceFile, ParityRun } from '@/pages/parity/evidence'
import { MUTATIONS, mutate } from '@/pages/parity/mutations'
import { openApp } from '../support/app'

const documents = Object.values(import.meta.glob<NormalisedState>('../../../contracts/fixtures/expected/SC-*.json', { import: 'default', eager: true }))
const BANDUNG = 'SC-001-bandung-transfer'

const marked = (expected: ReturnType<typeof outcomeOf>, actual: ReturnType<typeof outcomeOf>) => PARTS.flatMap((part) => rowsOf(part, expected, actual).filter(({ differs }) => differs).map(({ key }) => `${part} ${key}`))

describe('the rows of a comparison', () => {
  it('mark nothing when both documents are the same', () => {
    for (const document of documents) expect(marked(outcomeOf(document), outcomeOf(document))).toEqual([])
  })

  it('mark every changed value once, in the part where it belongs', () => {
    const parts = { balance: 'balances', amount: 'journals', side: 'journals', error: 'steps', field: 'steps', status: 'steps', items: 'batches' }
    for (const document of documents)
      for (const mutation of MUTATIONS) {
        const changed = mutate(outcomeOf(document), mutation)
        if (!changed) continue
        const found = marked(outcomeOf(document), changed.outcome)
        expect(found.length).toBeGreaterThan(0)
        expect([document.scenario, mutation, found.every((row) => row.startsWith(parts[mutation]))]).toEqual([document.scenario, mutation, true])
      }
  })

  it('mark an amount that only one of them has', () => {
    const [document] = documents
    const expected = outcomeOf(document!)
    const last = expected.journals.at(-1)!
    const shorter = { ...expected, journals: expected.journals.slice(0, -1) }
    // One row a line, and one for the narrative when the journal has one.
    const rows = last.lines.length + (last.narrative === null ? 0 : 1)
    expect(marked(expected, shorter)).toHaveLength(rows)
    expect(marked(shorter, expected)).toHaveLength(rows)
  })

  it('mark a changed narrative and a batch run that only one of them has', () => {
    const expected = outcomeOf(documents.find(({ scenario }) => scenario === 'SC-027-period-restart')!)
    const worded = { ...expected, journals: expected.journals.map((journal, index) => (index === 0 ? { ...journal, narrative: 'Another text' } : journal)) }
    expect(marked(expected, worded)).toEqual([`journals ${expected.journals[0]!.label}.narrative`])
    const { kind, businessDate, steps } = expected.batches.at(-1)!
    const found = marked(expected, { ...expected, batches: expected.batches.slice(0, -1) })
    expect(found).toHaveLength(steps.length + 2)
    expect(found.every((row) => row.startsWith(`batches ${kind}|${businessDate}.`))).toBe(true)
  })
})

/** The committed evidence with one file changed, as another machine could have written it. */
async function serve(change: (files: readonly EvidenceFile[]) => readonly EvidenceFile[]): Promise<Evidence> {
  const real = await evidence.readEvidence()
  const changed = { ...real, files: change(real.files) }
  vi.spyOn(evidence, 'readEvidence').mockResolvedValue(changed)
  return changed
}

const rewrite = (engine: string, change: (run: ParityRun) => ParityRun) => (files: readonly EvidenceFile[]) =>
  files.map((file) => (file.entry.path === `evidence/parity/${engine}.json` ? { ...file, document: change(file.document as unknown as ParityRun) as unknown as EvidenceFile['document'] } : file))

const table = (name: string) => screen.findByRole('table', { name })
const rowOf = async (name: string, text: string) => within(await table(name)).getByText(text).closest('tr')!

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the dashboard', () => {
  it('keeps the interpreted source apart from native evidence, which is pending', async () => {
    openApp('/parity')
    expect(await rowOf('Engines', 'Interpreted RPG')).toHaveTextContent('Interpreted stand-in')
    const native = await rowOf('Engines', 'Native IBM i')
    expect(native).toHaveTextContent('Native verification pending')
    expect(native).not.toHaveTextContent('commit')
  })

  it('counts the scenarios of an area that differ', async () => {
    await serve(rewrite('reference', (run) => ({ ...run, verdict: 'DIFFERS', summary: { ...run.summary, match: 69, differs: 1 }, results: run.results.map((result) => (result.scenario === BANDUNG ? { ...result, verdict: 'DIFFERS' } : result)) })))
    openApp('/parity')
    expect(await rowOf('Engines', 'Java reference')).toHaveTextContent('1 of 70 differ')
    expect(await rowOf('By area', 'Transfers and reversals')).toHaveTextContent('1 differ')
    expect(await rowOf('By area', 'Cash and tills')).not.toHaveTextContent('differ')
    expect(await rowOf('Scenarios', 'Bandung transfer with reversal and re-entry')).toHaveTextContent('Differs')
    expect(screen.getByText('1 engine differs from the expected documents.')).toBeInTheDocument()
  })

  it('says that an engine without a file was not recorded', async () => {
    await serve((files) => files.filter(({ entry }) => entry.path !== 'evidence/parity/reference.json'))
    openApp('/parity')
    expect(await rowOf('Engines', 'Java reference')).toHaveTextContent('Not recorded')
  })

  it('shows how to record a measurement that is missing', async () => {
    await serve((files) => files.filter(({ entry }) => entry.path !== 'evidence/reference/recovery.json'))
    openApp('/parity?view=measured')
    expect(await screen.findByText('python3 tools/evidence/recovery.py')).toBeInTheDocument()
  })

  it('finds a file that was changed after the index was written', async () => {
    // The other files count as current, whatever the state of the recorded evidence is.
    await serve((files) => files.map((file, position) => ({ ...file, intact: position !== 0, entry: { ...file.entry, contract: position === 0 ? 'OLDER' : 'CURRENT' } })))
    openApp('/parity?view=files')
    expect(await screen.findByRole('group', { name: '1 evidence file does not have the SHA-256 of the index' })).toBeInTheDocument()
    expect(within(await table('List')).getByText('Changed')).toBeInTheDocument()
    expect(within(await table('List')).getByText('Older contract')).toBeInTheDocument()
  })

  it('offers another try when the evidence cannot be downloaded', async () => {
    vi.spyOn(evidence, 'readEvidence').mockRejectedValueOnce(new Error('offline'))
    openApp('/parity')
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await rowOf('Engines', 'Java reference')).toHaveTextContent('70 of 70 match')
  })
})

describe('one scenario', () => {
  it('shows what a recorded engine did differently, at its place', async () => {
    const expected = outcomeOf(documents.find(({ scenario }) => scenario === BANDUNG)!)
    const { outcome } = mutate(expected, 'balance')!
    await serve(rewrite('reference', (run) => ({ ...run, results: run.results.map((result) => (result.scenario === BANDUNG ? { ...result, verdict: 'DIFFERS', actual: 'f'.repeat(64), document: outcome, differences: compareOutcomes(expected, outcome) } : result)) })))
    const { user } = openApp(`/parity/${BANDUNG}?engine=reference`)
    // The balance, and the figure that the scenario states by hand for the same account.
    expect(await screen.findByRole('group', { name: 'Java reference differs in 2 values' })).toBeInTheDocument()
    expect(await rowOf('Values that differ', 'accounts.001400000001.ledger')).toHaveTextContent('12000001.00')
    expect(await rowOf('Against the hand calculation', 'anchor.ledger.001400000001')).toHaveTextContent('12000001.00')
    await user.click(screen.getByRole('tab', { name: /^Balances, \d differ/ }))
    expect(await rowOf('Balances', '12.000.001')).toHaveTextContent('Differs')
  })

  it('does not count a result for an older document', async () => {
    await serve(rewrite('reference', (run) => ({ ...run, results: run.results.map((result) => ({ ...result, expected: '0'.repeat(64), actual: '0'.repeat(64) })) })))
    openApp(`/parity/${BANDUNG}?engine=reference`)
    expect(await screen.findByRole('group', { name: 'Recorded with an older contract' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Actual' })).not.toBeInTheDocument()
  })

  it('runs in the browser and finds a value that is changed afterwards', async () => {
    const { user } = openApp(`/parity/${BANDUNG}?engine=live`)
    expect(await screen.findByRole('group', { name: 'No result yet' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Run it in this browser' }))
    await waitFor(() => expect(screen.getByRole('group', { name: 'This browser gives the expected document' })).toHaveFocus())
    await user.selectOptions(screen.getByRole('combobox', { name: 'Changed value' }), 'status')
    expect(await screen.findByRole('group', { name: 'The comparison found the change' })).toBeInTheDocument()
    expect(await rowOf('Values that differ', 'steps.transfer.status')).toHaveTextContent('REJECTED')
  })
})
