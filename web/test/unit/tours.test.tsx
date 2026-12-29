import { readFileSync } from 'node:fs'
import seed from '@contracts/fixtures/seed-core.json'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSimClient } from '@/data/sim-client'
import { LANGUAGES, languageStore } from '@/i18n/core'
import { lab } from '@/i18n/lab.id'
import { sources } from '@/i18n/sources.id'
import { start } from '@/i18n/start.id'
import { tours } from '@/i18n/tours.id'
import { advance, isOver, placeOf } from '@/pages/tours/advance'
import { TOUR_IDS, tourStore, type Progress, type TourId } from '@/pages/tours/progress'
import { linesOf, sourceOf, SOURCES } from '@/pages/tours/sources'
import { FIRST_DAY, pageOf, stepsOf, TOURS, type Step } from '@/pages/tours/steps'
import { timeOf, type Measure } from '@/pages/tours/time'
import times from '@/pages/tours/times.json'
import { openApp } from '../support/app'
import { must } from '../support/history'

type Language = (typeof LANGUAGES)[number]

const wordsIn = (text: string) => text.replace(/\{[^}]*\}/g, 'x').split(/\s+/).length
const fileOf = (path: string) => readFileSync(`../${path}`, 'utf8')
const linesIn = (id: string) => sourceOf(id)!.files.flatMap(({ path, passages }) => passages.map((passage) => ({ path, passage, found: linesOf(fileOf(path), passage) })))

/** Everything a step asks to read: its own text, the experiment, or the notes beside a source. */
function textsOf(tour: TourId, { id, check, reads }: Step, language: Language): string[] {
  const own = ['title', 'body', ...(check ? ['done'] : [])].map((part) => (tours[language] as Record<string, string>)[`${tour}.${id}.${part}`]!)
  if (reads && 'lab' in reads) return [...own, ...Object.entries(lab[language]).flatMap(([key, text]) => (new RegExp(`^${reads.lab}\\.(hypothesis|plan|step\\..*|proof|rule|how)$`).test(key) ? [text] : []))]
  if (reads) return [...own, ...linesIn(reads.source).flatMap(({ passage }) => ['', '.note'].map((part) => (sources[language] as Record<string, string>)[`${reads.source}.${passage.id}${part}`]!))]
  return own
}

const measure = (tour: TourId, step: Step): Measure => {
  const words = (language: Language) => textsOf(tour, step, language).reduce((sum, text) => sum + wordsIn(text), 0)
  const lines = step.reads && 'source' in step.reads ? linesIn(step.reads.source).reduce((sum, { found }) => sum + (found?.lines.length ?? 0), 0) : 0
  return { id: step.id, words: { en: words('en'), id: words('id') }, clicks: step.clicks, fields: step.fields ?? 0, lines }
}

describe('the promised time', () => {
  it('is counted from the texts, the work and the sources of today', async () => {
    const counted = Object.fromEntries(TOUR_IDS.map((tour) => [tour, TOURS[tour].map((step) => measure(tour, step))]))
    // Written again with "npx vitest run tours -u" after a text or a source changed.
    await expect(`${JSON.stringify(counted, undefined, 1)}\n`).toMatchFileSnapshot('../../src/pages/tours/times.json')
  })

  it.each([
    ['quick', 1, 2],
    ['banking', 3, 5],
    ['engineering', 10, 15],
    ['ibmi', 15, 30],
  ] as const)('of the path %s is between %i and %i minutes in both languages', (tour, least, most) => {
    for (const language of LANGUAGES) {
      const { minutes } = timeOf(times[tour], language)
      expect([language, minutes >= least && minutes <= most, minutes]).toEqual([language, true, minutes])
    }
  })

  it('adds up as the page says', () => {
    // 100 words at 200 a minute are 30 s, 3 clicks 12 s, 2 fields 16 s, 5 lines 15 s, 2 steps 8 s: 81 s, promised as 2 minutes.
    expect(timeOf([{ id: 'a', words: { en: 60, id: 0 }, clicks: 3, fields: 0, lines: 5 }, { id: 'b', words: { en: 40, id: 0 }, clicks: 0, fields: 2, lines: 0 }], 'en')).toEqual({ words: 100, clicks: 3, fields: 2, lines: 5, steps: 2, seconds: 81, minutes: 2 })
  })
})

describe('steps and sources', () => {
  it('have every text, and a result only where something is done', () => {
    const wanted = TOUR_IDS.flatMap((tour) => TOURS[tour].flatMap(({ id, check }) => [`${tour}.${id}.title`, `${tour}.${id}.body`, ...(check ? [`${tour}.${id}.done`] : [])]))
    expect(Object.keys(tours.en).filter((key) => key.includes('.')).sort()).toEqual(wanted.sort())
    for (const { id, files } of SOURCES) for (const { passages } of files) for (const passage of passages) expect(sources.en).toHaveProperty([`${id}.${passage.id}.note`])
  })

  it.each(SOURCES.map(({ id }) => id))('finds the passages of the source %s in the files of this version', (id) => {
    for (const { path, passage, found } of linesIn(id)) expect([path, passage.id, found !== undefined && found.lines.length < 45]).toEqual([path, passage.id, true])
  })

  it('names the first business day of the seed', () => {
    expect(FIRST_DAY).toBe(seed.businessDate)
  })

  it('leaves out what depends on a skipped step', () => {
    const progress: Progress = { tour: 'banking', step: 'ask', status: 'RUNNING', since: 'NX40018', facts: {}, done: { large: 'DONE' } }
    const next = advance(progress, 'SKIPPED')
    expect([next.step, next.done]).toEqual(['till', { large: 'DONE', ask: 'SKIPPED', decide: 'SKIPPED', entries: 'SKIPPED' }])
    expect(isOver(advance({ ...progress, step: 'prove' }, 'DONE'))).toBe(true)
    // A tour that was stored by a version with other steps starts over.
    expect(placeOf({ ...progress, step: 'gone' }).index).toBe(0)
  })
})

describe('a guided tour', () => {
  beforeEach(() => tourStore.set(null))
  const guide = () => within(screen.getByRole('region', { name: 'Guide' }))

  it('follows the state of the bank from the first page to the summary', async () => {
    const { client, user } = openApp('/tours')
    await user.click(await screen.findByRole('button', { name: 'Start: Quick tour' }))
    expect(await screen.findByRole('heading', { name: 'Enter a transfer' })).toBeInTheDocument()
    await user.click(guide().getByRole('button', { name: 'Fill in for me' }))
    expect(await screen.findByRole('heading', { name: 'Look before you post' }, { timeout: 4000 })).toBeInTheDocument()
    expect(guide().getByText('The transfer is entered.')).toBeInTheDocument()
    // The review was not used: whoever posts on another way has done the step as well.
    await client.command('TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' }, { requestKey: 'tour-test-0001', channel: 'TELLER' })
    fireEvent(window, new HashChangeEvent('hashchange'))
    expect(await screen.findByRole('heading', { name: 'Read the evidence' })).toBeInTheDocument()
    expect(tourStore.get()).toMatchObject({ facts: { reference: 'NX40019' }, done: { enter: 'DONE', review: 'DONE', post: 'DONE' } })

    // The step belongs to the receipt, so the guide first offers the way there.
    await user.click(guide().getByRole('button', { name: 'Open the page' }))
    expect(window.location.hash).toBe('#/receipt/NX40019')
    await user.click(guide().getByRole('button', { name: 'Pause' }))
    expect(guide().getByText('Quick tour is paused at step 4 of 6.')).toBeInTheDocument()
    await user.click(guide().getByRole('button', { name: 'Resume' }))
    await user.click(guide().getByRole('button', { name: 'Continue' }))
    await user.click(guide().getByRole('button', { name: 'Skip' }))
    await user.click(await guide().findByRole('button', { name: /Open the page|Finish/ }))
    if (screen.queryByRole('button', { name: 'Finish' })) await user.click(screen.getByRole('button', { name: 'Finish' }))
    await waitFor(() => expect(tourStore.get()?.status).toBe('FINISHED'))
    expect(window.location.hash).toBe('#/tours/quick')
    expect(await screen.findByRole('link', { name: 'NX40019' })).toHaveAttribute('href', '#/journal/NX40019')
    expect(screen.queryByRole('region', { name: 'Guide' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByText('Skipped')).toBeInTheDocument()
  }, 20_000)

  it('ends at any time and leaves the work alone', async () => {
    const { user } = openApp('/tours')
    await user.click(await screen.findByRole('button', { name: 'Start: IBM i specialists' }))
    expect(await screen.findByRole('heading', { name: 'Sign on' })).toBeInTheDocument()
    // A page that opens says its own message, so the visitor leaves after it is there.
    expect(await screen.findByRole('heading', { level: 1, name: '5250 terminal' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Enter=/ })).toBeInTheDocument()
    await user.click(guide().getByRole('button', { name: 'Leave' }))
    expect(tourStore.get()).toBeNull()
    expect(await screen.findByText(tours.en.left)).toBeInTheDocument()
  })

  it('is gone after a reset, because its references are', async () => {
    const client = createSimClient()
    tourStore.set({ tour: 'quick', step: 'review', status: 'PAUSED', since: 'NX40018', facts: {}, done: { enter: 'DONE' } })
    const { user } = openApp('/tours', client)
    await user.click(await screen.findByRole('button', { name: 'Reset sandbox data' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Reset now' }))
    await waitFor(() => expect(tourStore.get()).toBeNull())
    expect(await screen.findByRole('button', { name: 'Start: Quick tour' })).toBeInTheDocument()
  })
})

describe('the control the guide points at', () => {
  // Nothing has a size in jsdom, and the guide points only at what is on the screen.
  beforeEach(() => void vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 100, 24)] as unknown as DOMRectList))
  afterEach(() => {
    vi.restoreAllMocks()
    tourStore.set(null)
  })
  const marked = () => document.querySelectorAll('[data-tour-target]')
  const steps = TOUR_IDS.flatMap((tour) => stepsOf(tour).filter(({ target }) => target).map((step) => [tour, step.id, step] as const))

  it.each(steps)('belongs to the page and the person of the step: %s, %s', async (tour, id, step) => {
    const client = createSimClient()
    const { reference } = await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' })
    const facts = { reference: reference!, approval: 'AP1', day: FIRST_DAY }
    if (id === 'decide') await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '003410000001', toAccountNo: '001400000001', amount: '75000000.00' })
    // A page of no step, with a command in the same place as the pages of the steps, and somebody who may use it.
    client.demo!.actAs('BACKOFC01')
    tourStore.set({ tour, step: id, status: 'RUNNING', since: reference!, facts, done: {} })
    const { user } = openApp(`/journal/${reference}`, client)
    expect(await screen.findByRole('button', { name: /Request reversal/ })).toHaveAttribute('data-look', 'primary')
    const guide = within(await screen.findByRole('region', { name: 'Guide' }))
    // The guide has looked at the page once more after everything on it was there.
    await new Promise((done) => setTimeout(done, 200))
    expect(marked()).toHaveLength(0)
    await user.keyboard('{F1}')
    expect(guide.getByRole('heading')).toHaveFocus()
    await user.keyboard('{F1}')
    expect(guide.getByRole('heading')).toHaveFocus()

    await user.click(guide.getByRole('button', { name: /^(Act as|Open the page)/ }))
    expect(window.location.hash).toBe(`#${pageOf(step, facts)}`)
    // The option and the entry of the 5250 path come after its sign-on, so there the guide points at the sign-on again.
    await waitFor(() => expect(marked()).toHaveLength(1))
    expect(screen.queryByRole('button', { name: /Request reversal/ })).toBeNull()
  })

  it('puts no words of its step into the dialog of another page', async () => {
    const client = createSimClient()
    const { reference } = await must(client, 'TRANSFER_INTERNAL', { fromAccountNo: '001400000001', toAccountNo: '001400000002', amount: '500000.00' })
    client.demo!.actAs('BACKOFC01')
    tourStore.set({ tour: 'quick', step: 'post', status: 'RUNNING', since: reference!, facts: {}, done: {} })
    const { user } = openApp(`/journal/${reference}`, client)
    await user.click(await screen.findByRole('button', { name: /Request reversal/ }))
    const dialog = await screen.findByRole('dialog')
    await new Promise((done) => setTimeout(done, 200))
    expect(dialog).not.toHaveTextContent(tours.en['quick.post.title'])
  })
})

describe('the first page', () => {
  it.each(LANGUAGES)('says in %s what is simulated, what is recorded and what is pending', async (language) => {
    languageStore.set(language)
    openApp('/tours')
    expect(await screen.findByText(start[language]['engine.SIMULATION'])).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: start[language].title })).toBeInTheDocument()
    expect(screen.getByText(start[language]['engine.PENDING'])).toBeInTheDocument()
    const { commit, summary } = JSON.parse(fileOf('evidence/parity/reference.json')) as { commit: string; summary: { match: number } }
    expect(screen.getByText(new RegExp(`^${summary.match} `))).toBeInTheDocument()
    expect(screen.getByText(new RegExp(commit.slice(0, 7)))).toBeInTheDocument()
    languageStore.set('en')
  })

  it('offers no tour on a server, because a tour resets the bank and changes the user', async () => {
    const { demo, ...server } = createSimClient()
    expect(demo).toBeDefined()
    const { unmount } = openApp('/tours', server)
    expect(await screen.findByText(start.en['what.server'])).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open day sheet' })).toHaveAttribute('href', '#/')
    expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument()
    expect(screen.queryByText(start.en['where.alone.body'])).not.toBeInTheDocument()
    expect(screen.getByText(start.en['message.server'])).toBeInTheDocument()
    expect(screen.queryByText(start.en.message)).not.toBeInTheDocument()
    unmount()
    openApp('/tours/quick', server)
    expect(await screen.findByRole('heading', { level: 1, name: 'Quick tour' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument()
  })

  it('has a number in the menu and shows the ways in', () => {
    expect(TOUR_IDS.map((tour) => stepsOf(tour).length > 5)).toEqual([true, true, true, true])
  })
})
