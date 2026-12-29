import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { Page, TestInfo } from '@playwright/test'
import { auditLayout, type Finding } from './audit'
import { isTouch, settle, VIEWS, wear, type View } from './looks'

/** What one state showed in one look. The reporter adds these up. */
export interface Visit {
  state: string
  path: string
  look: string
  findings: Finding[]
}

export const ATTACHMENT = 'quality-visits'
/** Layout only, in one theme and without pictures: enough while a style is being repaired, never evidence. */
export const DRAFT = Boolean(process.env.QUALITY_DRAFT)
export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

const require = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'))
const axeSource = (require('axe-core') as { source: string }).source

interface Violation { id: string; impact: string | null; nodes: { target: unknown[]; failureSummary?: string }[] }
declare const axe: { run(context: Document, options: object): Promise<{ violations: Violation[] }> }

/** The rules of axe with a serious or critical effect. Lighter ones are findings too, because the pages have none. */
export async function runAxe(page: Page): Promise<Finding[]> {
  if (!(await page.evaluate(() => 'axe' in globalThis))) await page.evaluate(axeSource)
  const modal = (await page.locator('dialog[open]').count()) > 0
  const violations = await page.evaluate(
    async ({ tags, modal }) =>
      // Behind a modal dialog the page and its level one heading are inert, so axe cannot see the heading.
      (await axe.run(document, { runOnly: tags, resultTypes: ['violations'], rules: { 'page-has-heading-one': { enabled: !modal } } })).violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) })),
    { tags: TAGS, modal },
  )
  return violations.flatMap(({ id, impact, nodes }) => nodes.map(({ target, failureSummary }) => ({ rule: `axe:${impact ?? 'unknown'}:${id}`, text: String(target.join(' ')), detail: (failureSummary ?? '').replace(/\s+/g, ' ') })))
}

export interface Observation {
  /** Further findings, for example of a walk with the keyboard. */
  more?: (page: Page) => Promise<Finding[]>
  /** Paper has a width of its own and no controls. */
  paper?: boolean
  layout?: boolean
  /** The caller has widened the letters. */
  wide?: boolean
  picture?: boolean
  /** Whether the picture shows the page beyond the window. */
  whole?: boolean
}

/** Shows one state in every width and theme. The language belongs to the run, because a change of it loads the page again. */
export class Matrix {
  private step = 0
  private readonly visits: Visit[] = []

  constructor(
    private readonly page: Page,
    private readonly info: TestInfo,
    private readonly language: string,
  ) {}

  async visit(state: string, views: readonly View[] = VIEWS): Promise<void> {
    const { page } = this
    this.step += 1
    const home = { size: page.viewportSize()!, top: await page.evaluate(() => scrollY) }
    // The state may show how a field reacts to the pointer. The matrix shows the page without one.
    await page.mouse.move(0, 0)
    for (const view of DRAFT ? views.filter(({ theme }) => theme === 'light') : views) {
      await wear(page, view)
      const look = `${view.width}-${view.theme}-${this.language}`
      if (!DRAFT) await this.picture(look, `${this.info.file.replace(/^.*\/|\.spec\.ts$/g, '')}-${this.slug()}-${String(this.step).padStart(2, '0')}-${state}`)
      // The layout is the same in both themes, the colours are not.
      const layout = view.theme === views[0]!.theme ? await page.evaluate(auditLayout, { touch: isTouch(view.width) }) : []
      this.visits.push({ state: `${this.info.titlePath.slice(1).join(' > ')} > ${state}`, path: new URL(page.url()).hash.slice(1) || '/', look, findings: [...layout, ...(DRAFT ? [] : await runAxe(page))] })
    }
    await wear(page, { width: home.size.width, theme: 'light' }, home.size.height)
    await page.evaluate((top) => scrollTo(0, top), home.top)
    await settle(page)
  }

  /** Looks once, under a condition the caller has set: a zoom, wide letters, forced colours, paper or the keyboard. */
  async observe(state: string, look: string, size: { width: number; height: number }, { more, paper, layout = true, wide, picture = true, whole = size.height > 225 }: Observation = {}): Promise<void> {
    const { page } = this
    await page.setViewportSize(size)
    await settle(page)
    const findings = [...(layout ? await page.evaluate(auditLayout, { touch: false, paper, wide }) : []), ...((await more?.(page)) ?? [])]
    if (picture && !DRAFT) await this.picture(`${look}-${this.language}`, state, whole)
    this.visits.push({ state, path: new URL(page.url()).hash.slice(1) || '/', look: `${look}-${this.language}`, findings })
  }

  /** A dialog fills the window, so it is shown as it is. A page is shown whole, with its message line at the end instead of across its middle. */
  private async picture(look: string, name: string, whole = true): Promise<void> {
    const folder = `test-results/quality/${look}`
    await mkdir(folder, { recursive: true })
    const fullPage = whole && (await this.page.locator('dialog[open]').count()) === 0
    await this.page.screenshot({ path: `${folder}/${name}.png`, fullPage, ...(fullPage && { style: 'footer { position: static !important }' }) })
  }

  /** Short and stable, so that a picture is found again. */
  private slug(): string {
    return this.info.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').split('-').slice(0, 5).join('-')
  }

  /** Hands the visits to the reporter and fails the test at its end, so that one problem does not hide the others. */
  async close(consoleErrors: readonly string[]): Promise<void> {
    const visits: Visit[] = consoleErrors.length ? [...this.visits, { state: this.info.titlePath.slice(1).join(' > '), path: '', look: this.language, findings: consoleErrors.map((text) => ({ rule: 'console', text, detail: '' })) }] : this.visits
    await this.info.attach(ATTACHMENT, { contentType: 'application/json', body: JSON.stringify(visits) })
    await this.info.attach('browser', { contentType: 'text/plain', body: `Chromium ${this.page.context().browser()?.version() ?? ''}` })
    const problems = this.visits.flatMap(({ state, look, findings }) => findings.map(({ rule, text, detail }) => `${look} ${state.split(' > ').at(-1)}: ${rule} "${text}" ${detail}`))
    if (problems.length) throw new Error(`${problems.length} findings\n${problems.slice(0, 40).join('\n')}`)
  }
}
