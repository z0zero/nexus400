import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readMarkdown } from './markdown.mjs'

const at = (path) => new URL(`../../${path}`, import.meta.url)
const read = (path) => readFileSync(at(path), 'utf8')

const PAGES = 'web/src/pages'
const areas = readdirSync(at(PAGES), { recursive: true }).filter((path) => path.endsWith('area.ts'))
/** Addresses of all pages, a part that varies as any text. */
const addresses = areas.flatMap((path) => [...read(`${PAGES}/${path}`).matchAll(/path: '([^']+)'/g)]).map(([, path]) => new RegExp(`^${path.replace(/:\w+/g, '[^/]+')}$`))
const experiments = /EXPERIMENT_IDS = \[([^\]]+)\]/.exec(read(`${PAGES}/lab/experiments.ts`))[1].match(/[\w-]+/g)

test('the links from the README into the simulation lead to pages and experiments that exist', () => {
  const targets = readMarkdown(read('README.md')).links.flatMap(({ target }) => /^http:\/\/localhost:4300\/#(.+)$/.exec(target)?.[1] ?? [])
  assert.ok(targets.length > 0, 'the README names no page')
  for (const target of targets) {
    assert.ok(addresses.some((address) => address.test(target)), `no page ${target}`)
    const experiment = /^\/lab\/(.+)$/.exec(target)?.[1]
    if (experiment) assert.ok(experiments.includes(experiment), `no experiment ${experiment}`)
  }
})
