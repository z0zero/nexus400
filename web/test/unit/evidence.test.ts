/** The committed evidence, read as it lies in the repository. tools/evidence/index.mjs --check looks at the same files with Node.js alone. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Scenario } from '@/engine'
import { scenarios as titles } from '@/i18n/scenarios.id'
import { canonicalOutcome } from '@/pages/parity/compare'
import { ENGINES, type Entry, type ParityRun, type ScenarioEntry } from '@/pages/parity/evidence'
import { areaOf, AREAS, shortOf } from '@/pages/parity/scenarios'

const root = join(import.meta.dirname, '../../..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const json = <T>(file: string): T => JSON.parse(read(file)) as T
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

const index = json<{ scenarios: ScenarioEntry[]; files: Entry[] }>('evidence/index.json')
const names = readdirSync(join(root, 'contracts/fixtures/scenarios')).filter((name) => name.startsWith('SC-')).map((name) => name.replace('.json', '')).sort()

describe('the index', () => {
  it('has the SHA-256 of every file', () => {
    expect(index.files.length).toBeGreaterThan(5)
    for (const { path, sha256 } of index.files) expect([path, digest(read(path))]).toEqual([path, sha256])
  })

  it('leaves no evidence file out', () => {
    const present = ['parity', 'reference', 'data', 'tests'].flatMap((folder) => (existsSync(join(root, 'evidence', folder)) ? readdirSync(join(root, 'evidence', folder)).map((name) => `evidence/${folder}/${name}`) : []))
    const listed = index.files.map(({ path }) => path)
    expect(present.filter((path) => path.endsWith('.json') && !listed.includes(path))).toEqual([])
  })

  it('lists the scenarios of the contract', () => {
    expect(index.scenarios.map(({ id }) => id)).toEqual(names)
  })
})

describe('the recorded parity runs', () => {
  const runs = ENGINES.map((engine) => json<ParityRun>(`evidence/parity/${engine}.json`))
  const expected = new Map(names.map((id) => [id, digest(canonicalOutcome(json<object>(`contracts/fixtures/expected/${id}.json`)))]))

  it('cover every scenario, each with its own class of evidence', () => {
    expect(runs.map(({ evidenceClass }) => evidenceClass)).toEqual(['ORACLE', 'SIMULATION', 'REFERENCE', 'INTERPRETED_STAND_IN', 'NATIVE'])
    for (const { results } of runs) expect(results.map(({ scenario }) => scenario)).toEqual(names)
  })

  it('call a match only what has the digest of the expected document', () => {
    for (const { engine, results } of runs)
      for (const { scenario, verdict, actual } of results) {
        if (verdict === 'MATCH') expect([engine, scenario, actual]).toEqual([engine, scenario, expected.get(scenario)])
        if (verdict === 'PENDING') expect([engine, scenario, actual]).toEqual([engine, scenario, undefined])
      }
  })
})

describe('the scenarios', () => {
  it('have an area each, and no area is empty', () => {
    expect(index.scenarios.filter((scenario) => !areaOf(scenario)).map(({ id }) => id)).toEqual([])
    expect(AREAS.filter((area) => !index.scenarios.some((scenario) => areaOf(scenario) === area))).toEqual([])
  })

  it('keep the titles of the contract', () => {
    expect(titles.en).toEqual(Object.fromEntries(names.map((id) => [shortOf(id), json<Scenario>(`contracts/fixtures/scenarios/${id}.json`).title])))
  })
})
