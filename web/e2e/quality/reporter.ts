import { mkdirSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { fileURLToPath } from 'node:url'
import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { heading, now, output } from '../../../tools/evidence/record.mjs'
import { LANGUAGES, THEMES, WIDTHS } from './looks'
import { ATTACHMENT, DRAFT, type Visit } from './matrix'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** What the pictures depend on. The run is out of date as soon as one of these files changes. */
const SOURCES = ['web/src', 'web/e2e', 'web/public', 'web/index.html', 'web/playwright.config.ts', 'web/playwright.quality.config.ts', 'web/package-lock.json', 'contracts']

/** What is counted, and the rules that belong to it. A rule that nothing names makes the last line of the result fail. */
const CHECKS: readonly [statement: string, rule: RegExp, looks: RegExp][] = [
  ['no page scrolls sideways, and no table on a desktop', /^sideways$/, /./],
  ['no text or value is cut off', /^(cut|outside|spill)$/, /./],
  ['no text lies on another', /^overlap$/, /./],
  ['the message line hides nothing at the end of a page and leaves a low window to the work', /^covered$/, /./],
  ['controls are at least 24 pixels wide and high, 44 for a finger', /^target$/, /./],
  ['axe finds nothing serious or critical', /^axe:(serious|critical|unknown):/, /./],
  ['axe finds nothing moderate or minor', /^axe:(moderate|minor):/, /./],
  ['no error in the browser console', /^console$/, /./],
  ['the keyboard focus is visible and not covered', /^focus$/, /^keyboard-/],
  ['nothing moves when reduced motion is asked for', /^motion$/, /^reduced-motion-/],
  ['forced colours are in force', /^colours$/, /^forced-colours-/],
  ['paper shows no controls and cuts no table', /^paper$/, /^print-/],
]

/** Findings of one check in the form of the other evidence files. */
const count = (actual: number) => ({ expected: 0, actual, passed: actual === 0 })

/** Adds up what the workers saw and writes one small file. It is evidence when it is copied to evidence/quality. */
export default class QualityReporter implements Reporter {
  /** Read before the run, because it takes half an hour and somebody may go on working. */
  private readonly tested = heading(SOURCES, { commit: output('git', ['rev-parse', 'HEAD']) })
  private readonly loadBefore = loadavg()
  private readonly visits: Visit[] = []
  private readonly broken: string[] = []
  private config!: FullConfig
  private browser = ''

  onBegin(config: FullConfig): void {
    this.config = config
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const attached = result.attachments.find(({ name }) => name === ATTACHMENT)?.body
    const visits = attached ? (JSON.parse(attached.toString()) as Visit[]) : []
    this.visits.push(...visits)
    this.browser ||= result.attachments.find(({ name }) => name === 'browser')?.body?.toString() ?? ''
    // A test that ends without its visits stopped before it saw everything.
    if (result.status !== 'passed' && result.status !== 'skipped' && !visits.some(({ findings }) => findings.length)) this.broken.push(`${test.titlePath().slice(1).join(' > ')}: ${result.error?.message?.split('\n')[0] ?? result.status}`)
  }

  onEnd(result: FullResult): void {
    const findings = this.visits.flatMap(({ state, path, look, findings }) => findings.map((finding) => ({ look, state, path, ...finding })))
    const checks = CHECKS.map(([check, rule, looks]) => {
      const seen = this.visits.filter(({ look }) => looks.test(look))
      const { passed, ...counted } = count(findings.filter((finding) => rule.test(finding.rule)).length)
      // A check without a visit has shown nothing. A run of one project alone therefore never passes as a whole.
      return { check, visits: seen.length, ...counted, passed: passed && seen.length > 0 }
    }).filter(({ check }) => !(DRAFT && check.startsWith('axe')))
    const unnamed = findings.filter((finding) => !CHECKS.some(([, rule]) => rule.test(finding.rule)))
    checks.push({ check: 'no finding is left out above', visits: this.visits.length, ...count(unnamed.length) })
    checks.push({ check: 'every state was reached', visits: this.visits.length, ...count(this.broken.length) })
    const states = new Set(this.visits.map(({ state }) => state))
    const looks = new Set(this.visits.map(({ look }) => look))
    const document = {
      evidence: 'browser-quality',
      passed: !DRAFT && result.status === 'passed' && checks.every(({ passed }) => passed),
      ...this.tested,
      finishedAt: now(),
      uncommittedChanges: output('git', ['status', '--porcelain', '--', ...SOURCES]) !== '',
      executionMode: 'SIMULATION',
      command: DRAFT ? 'npm run quality with QUALITY_DRAFT, layout only' : 'npm run quality',
      versions: { browser: this.browser, playwright: this.config.version, node: process.versions.node },
      loadAverage: { before: this.loadBefore, after: loadavg() },
      matrix: { widths: WIDTHS, themes: THEMES, languages: LANGUAGES },
      states: states.size,
      addresses: new Set(this.visits.map(({ path }) => path.replace(/\?.*/, '')).filter(Boolean)).size,
      looks: looks.size,
      visits: this.visits.length,
      checks,
      stopped: this.broken,
    }
    mkdirSync(at('../../test-results/quality'), { recursive: true })
    writeFileSync(at('../../test-results/quality/result.json'), `${JSON.stringify(document, null, 2)}\n`)
    writeFileSync(at('../../test-results/quality/findings.json'), `${JSON.stringify(findings, null, 1)}\n`)
    console.log(`\n${states.size} states, ${this.visits.length} visits, ${findings.length} findings, ${this.broken.length} stopped. See test-results/quality.`)
  }

  printsToStdio(): boolean {
    return false
  }
}
