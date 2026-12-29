import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const SUITES = ['web/e2e', 'web/e2e-server']

/** The titles of the browser tests that skip themselves under some condition. */
function skipping(source) {
  const titles = []
  let title
  for (const line of source.split('\n')) {
    title = /\btest\(([`'])(.+?)\1,/.exec(line)?.[2] ?? title
    if (/\btest\.(skip|fixme)\(/.test(line)) titles.push(title.replace(/\$\{\w+\}/g, '…'))
  }
  return titles
}

test('the list of the tests that a screen size leaves out is complete', () => {
  const document = readFileSync(new URL('docs/testing.md', root), 'utf8')
  const listed = [...document.matchAll(/^\| ([^|]+) \| \[([\w.-]+)\]\(\.\.\/(web\/[^)]+)\) \|/gm)].map(([, title, , file]) => `${file}: ${title}`)
  const found = SUITES.flatMap((suite) =>
    readdirSync(new URL(suite, root), { recursive: true })
      .filter((name) => /\.(spec|check)\.ts$/.test(name))
      .flatMap((name) => skipping(readFileSync(new URL(`${suite}/${name}`, root), 'utf8')).map((title) => `${suite}/${name}: ${title}`)),
  )
  assert.ok(found.length > 0)
  assert.deepEqual(listed.sort(), found.sort())
})
