import { authorityOf } from '@/data/catalog'
import { ClientFailure, type BankClient } from '@/data/client'
import type { DataOf, ParamsOf, Resource } from '@/data/contract'
import { digitsOnly } from '@/lib/format'
import { compare, isZero, toMinor, type Decimal } from '@/lib/money'
import type { ExperimentId } from '@/pages/lab/experiments'
import { resultOf } from '@/pages/lab/results'
import { closingDesk } from '@/pages/till/desk'
import { transferDesk, transferEras } from '@/pages/transfer/desk'
import { RUPIAH_NOTES } from '@/ui/DenominationCount'
import { amountOf } from '@/ui/posting/checks'
import { prepare } from '@/ui/posting/useWork'
import type { Facts, TourId } from './progress'
import { isReady } from './time'

/** What a step can look at to find out whether it is done: the bank, the page and the draft. Never a click. */
export interface Probe {
  path: string
  since: string
  facts: Facts
  /** Reads as the person on the screen. What they may not see, or what is not there, is undefined. */
  read: <R extends Resource>(resource: R, params: ParamsOf<R>) => Promise<DataOf<R> | undefined>
  shows: (selector: string) => boolean
}

type Check = (probe: Probe) => Promise<Facts | undefined> | Facts | undefined

export interface Step {
  id: string
  /** Where the step happens. */
  page: string | ((facts: Facts) => string)
  /** Who can do it. Without a user anyone may look. */
  user?: string
  /** The control to use. The first one on the screen is marked. */
  target?: readonly string[]
  /** Says what is done, with facts for later steps. A step without it is read, and the visitor goes on. */
  check?: Check
  /** Work that is typed. The step waits until the visitor has stopped typing. */
  draft?: () => unknown
  /** Offers to type for the visitor. */
  fill?: (probe: Probe) => Promise<void> | void
  /** A fact an earlier step has to find. Without it the step is left out. */
  needs?: string
  /** What the visitor does by hand, for the working time. */
  clicks: number
  fields?: number
  /** Texts on the page that the step asks to read, for the reading time. */
  reads?: { lab: ExperimentId } | { source: string }
  /** The page belongs to an area that may not be finished. Then nobody is sent there. */
  route?: string
}

/** The business date of a fresh sandbox, the last one of its month. */
export const FIRST_DAY = '2026-01-30'
export const TELLER = 'TELLER01'
export const CHECKER = 'HEADTLR01'
export const OPERATOR = 'OPER01'

export const ACCOUNTS = { dina: '001400000001', raka: '001400000002', bahari: '003410000001' } as const
export const SMALL: Decimal = '500000.00'
export const LARGE: Decimal = '75000000.00'

const FORM_BUTTON = 'footer [data-look=primary]'
const DIALOG_BUTTON = 'dialog[open] [data-look=primary]'
const PAGE_BUTTON = 'main [data-look=primary]'

export const makeProbe = (client: BankClient, path: string, since: string, facts: Facts): Probe => ({
  path,
  since,
  facts,
  async read(resource, params) {
    try {
      return await client.read(resource, params)
    } catch (error) {
      if (error instanceof ClientFailure) return undefined
      throw error
    }
  },
  shows: (selector) => document.querySelector(selector) !== null,
})

const numberOf = (reference: string): number => Number(reference.slice(2)) || 0

/** The newest journal of the teller since the tour began, for example only those sent from the 5250 screen. */
const posted =
  ({ channel, fact = 'reference' }: { channel?: string; fact?: string } = {}): Check =>
  async ({ read, since }) => {
    const found = (await read('journals', { txnCode: 'TRF', size: 50 }))?.items.find((journal) => journal.maker === TELLER && numberOf(journal.reference) > numberOf(since) && (!channel || journal.channel === channel))
    return found && { [fact]: found.reference }
  }

/** A request of the teller that waits, whenever it was sent: it can be decided now. */
const requested: Check = async ({ read }) => {
  const found = (await read('approvals', { status: 'PENDING', size: 50 }))?.items.find(({ operation, maker }) => operation === 'TRANSFER_INTERNAL' && maker === TELLER)
  return found && { approval: found.approvalId }
}

/** A complete transfer on the teller's desk. Which accounts and how much is up to the visitor, as long as the step still makes sense. */
const entered =
  (enough: (amount: Decimal) => boolean = () => true): Check =>
  () => {
    const { from, to, amount } = transferDesk(TELLER).draft.get()
    const value = amountOf(amount, 'IDR')
    return digitsOnly(from).length === 12 && digitsOnly(to).length === 12 && value !== undefined && !isZero(value) && enough(value) ? {} : undefined
  }
const reviewed: Check = () => (transferDesk(TELLER).intent.get().phase.at === 'REVIEW' ? {} : undefined)

/** Whoever is faster than the text has done the step as well. */
const oneOf =
  (...checks: readonly Check[]): Check =>
  async (probe) => {
    for (const check of checks) {
      const found = await check(probe)
      if (found) return found
    }
    return undefined
  }

const typed =
  (from: string, to: string, amount: Decimal): Step['fill'] =>
  () =>
    prepare(transferDesk(TELLER), { from, to, amount: String(toMinor(amount) / 100n) })

/** The run of one batch for the date the tour met. */
const ran =
  (kind: 'EOD' | 'EOM' | 'SOD'): Check =>
  async ({ read, facts }) => {
    const runs = (await read('batch/runs', { size: 20 }))?.items.filter((run) => run.kind === kind && run.status === 'COMPLETED')
    const found = runs?.find(({ businessDate }) => (kind === 'SOD' ? businessDate > (facts.day ?? '') : businessDate === facts.day))
    return found && { [kind]: found.runId, ...(kind === 'SOD' && { opened: found.businessDate }) }
  }

const reconciled: Check = async ({ read, facts }) => {
  const newest = (await read('recon/runs', { size: 1 }))?.items[0]
  // The end of day reconciles as well. This step asks for a run by hand, on the day the visitor opened.
  return newest && newest.result === 'PASS' && newest.triggeredBy === OPERATOR && newest.businessDate === (facts.opened ?? newest.businessDate) ? { recon: newest.reconId } : undefined
}

/** The till is counted with the largest notes first. */
const countTill: Step['fill'] = async ({ read }) => {
  const till = (await read('tills', { user: TELLER, size: 100 }))?.items.find(({ status }) => status === 'OPEN')
  if (!till) return
  let rest = toMinor(till.expectedAmount) / 100n
  const pieces: Record<number, string> = {}
  for (const note of RUPIAH_NOTES) {
    const count = rest / BigInt(note)
    if (count > 0n) pieces[note] = String(count)
    rest -= count * BigInt(note)
  }
  prepare(closingDesk(`${TELLER}.${till.tillId}`), { pieces })
}

const tillClosed: Check = async ({ read }) => {
  const tills = (await read('tills', { user: TELLER, size: 100 }))?.items
  const day = await read('system/business-day', {})
  return tills && day && !tills.some(({ status }) => status === 'OPEN') ? { day: day.businessDate } : undefined
}

const experiment = (id: ExperimentId): Step => ({
  id,
  page: `/lab/${id}`,
  target: [FORM_BUTTON],
  clicks: 2,
  reads: { lab: id },
  check: () => {
    const result = resultOf(id)
    return result && result !== 'ERROR' ? {} : undefined
  },
})

const source = (id: string): Step => ({ id: `source-${id}`, page: `/tours/source/${id}`, clicks: 2, reads: { source: id } })
const planned = (id: 'rules' | 'parity' | 'architecture'): Step => ({ id, page: `/${id}`, route: `/${id}`, clicks: 2 })

const transferFields = (era: 'web' | '5250') => ['from', 'to', 'amount'].map((field) => `#transfer-${era}-${field}`)
const FORM = [...transferFields('web'), ...transferFields('5250'), FORM_BUTTON]
const transferDraft = () => transferDesk(TELLER).draft.get()

export const TOURS: Readonly<Record<TourId, readonly Step[]>> = {
  quick: [
    { id: 'enter', page: '/transfer', user: TELLER, target: FORM, clicks: 1, fields: 3, check: oneOf(posted(), reviewed, entered()), draft: transferDraft, fill: typed(ACCOUNTS.dina, ACCOUNTS.raka, SMALL) },
    { id: 'review', page: '/transfer', user: TELLER, target: [FORM_BUTTON], clicks: 1, check: oneOf(posted(), reviewed) },
    { id: 'post', page: '/transfer', user: TELLER, target: [DIALOG_BUTTON, FORM_BUTTON], clicks: 1, check: posted() },
    { id: 'evidence', page: ({ reference }) => `/receipt/${reference}`, user: TELLER, needs: 'reference', clicks: 1 },
    { id: 'terminal', page: '/transfer', user: TELLER, target: ['footer [aria-keyshortcuts=F9]', 'main label:has(input[value="5250"])'], clicks: 2, check: () => (transferEras().view.get().era === '5250' ? {} : undefined) },
    { id: 'engine', page: '/transfer', target: ['[data-mode]'], clicks: 1 },
  ],
  banking: [
    { id: 'large', page: '/transfer', user: TELLER, target: FORM, clicks: 1, fields: 3, check: oneOf(requested, entered((amount) => compare(amount, authorityOf('TELLER', 'IDR')) > 0)), draft: transferDraft, fill: typed(ACCOUNTS.bahari, ACCOUNTS.dina, LARGE) },
    { id: 'ask', page: '/transfer', user: TELLER, target: [DIALOG_BUTTON, FORM_BUTTON], clicks: 2, check: requested },
    {
      id: 'decide',
      page: ({ approval }) => `/approvals/${approval}`,
      user: CHECKER,
      target: [PAGE_BUTTON],
      needs: 'approval',
      clicks: 2,
      check: async ({ read, facts }) => {
        const decided = await read('approvals/{approvalId}', { approvalId: facts.approval! })
        return decided?.reference ? { reference: decided.reference } : undefined
      },
    },
    { id: 'entries', page: ({ reference }) => `/journal/${reference}`, user: CHECKER, needs: 'reference', clicks: 2 },
    { id: 'till', page: '/till/close', user: TELLER, target: [DIALOG_BUTTON, '#till-close-pieces-100000', FORM_BUTTON], clicks: 3, fields: 1, check: tillClosed, fill: countTill },
    { id: 'eod', page: '/batch', user: OPERATOR, target: [DIALOG_BUTTON, FORM_BUTTON], needs: 'day', clicks: 3, check: ran('EOD') },
    { id: 'eom', page: '/batch', user: OPERATOR, target: [DIALOG_BUTTON, FORM_BUTTON], needs: 'day', clicks: 3, check: ran('EOM') },
    { id: 'sod', page: '/batch', user: OPERATOR, target: [DIALOG_BUTTON, FORM_BUTTON], needs: 'day', clicks: 3, check: ran('SOD') },
    { id: 'prove', page: '/reconciliation', user: OPERATOR, target: [FORM_BUTTON], clicks: 2, check: reconciled },
  ],
  engineering: [
    { id: 'contract', page: '/tours', clicks: 1 },
    source('command'),
    experiment('interruption'),
    experiment('lost-reply'),
    experiment('changed'),
    experiment('deadlock'),
    experiment('restart'),
    experiment('seal'),
    { id: 'trace', page: '/transfer', user: TELLER, target: [DIALOG_BUTTON, ...FORM], clicks: 3, fields: 3, check: posted(), fill: typed(ACCOUNTS.dina, ACCOUNTS.raka, SMALL) },
    { id: 'journal', page: ({ reference }) => `/journal/${reference}`, user: TELLER, needs: 'reference', clicks: 2 },
    { id: 'audit', page: '/audit', user: 'AUDITOR01', clicks: 2 },
    { id: 'prove', page: '/reconciliation', user: OPERATOR, target: [FORM_BUTTON], clicks: 2, check: reconciled },
    planned('rules'),
    planned('parity'),
    planned('architecture'),
  ],
  ibmi: [
    { id: 'signon', page: '/terminal', user: TELLER, target: ['#session-sign-on [type=submit]'], clicks: 2, check: ({ shows }) => (shows('#session-sign-on') || !shows('main form, #session-menu') ? undefined : {}) },
    { id: 'option', page: '/terminal', user: TELLER, target: ['#session-option'], clicks: 1, fields: 1, check: ({ path, shows }) => (path === '/terminal' && shows('#transfer-5250-from') ? {} : undefined) },
    { id: 'post', page: '/terminal', user: TELLER, target: [...transferFields('5250'), '#transfer-5250 [type=submit]'], clicks: 2, fields: 3, check: posted({ channel: '5250' }), fill: typed(ACCOUNTS.dina, ACCOUNTS.raka, SMALL) },
    source('display'),
    source('program'),
    source('gate'),
    source('transfer'),
    source('journal'),
    source('binder'),
    source('batch'),
    source('status'),
    source('own'),
  ],
}

export const pageOf = ({ page }: Step, facts: Facts): string => (typeof page === 'string' ? page : page(facts))

/** The steps a visitor can take today. */
export const stepsOf = (tour: TourId): readonly Step[] => TOURS[tour].filter(({ route }) => !route || isReady(route))
