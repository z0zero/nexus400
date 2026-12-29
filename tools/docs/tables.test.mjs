import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withBlock } from './block.mjs'
import { costTable } from './data-cost.mjs'
import { serverPackages, webPackages } from './notices.mjs'

test('only the text between the marks of a block changes', () => {
  const document = 'Before\n<!-- data: written by tools/docs/data-cost.mjs -->\n\nold\n\n<!-- end of data -->\nAfter'
  const written = withBlock(document, 'data', '| new $& |\n')
  assert.equal(written, 'Before\n<!-- data: written by tools/docs/data-cost.mjs -->\n\n| new $& |\n\n<!-- end of data -->\nAfter')
  assert.equal(withBlock(written, 'data', '| new $& |'), written)
  assert.throws(() => withBlock('no marks', 'data', ''), /There is no block data/)
})

test('the cost of a data profile comes from its evidence file', () => {
  const demo = {
    profile: 'demo',
    size: { customers: 100, accounts: 150, transactions: 1000 },
    measured: { 'generate first': { seconds: 0.21 }, csvBytes: 1769028, verify: { seconds: 0.3 }, load: { seconds: { copy: 1.34, constraints: 0.13 }, databaseBytes: 16471731 }, databasePeakMiB: 115 },
    finishedAt: '2026-08-28T10:00:00Z',
    commit: 'abcdef0123',
  }
  const lines = costTable([demo]).split('\n')
  assert.deepEqual(lines.slice(0, 3), ['|  | `demo` |', '| --- | ---: |', '| Customers | 100 |'])
  assert.ok(lines.includes('| Load into PostgreSQL | 1.5 s |'))
  assert.ok(lines.includes('| Size of the files | 1.8 MB |'))
  assert.ok(lines.includes('| Recorded | 2026-08-28, commit `abcdef0` |'))
})

test('a notice names what is shipped and leaves out tools and starters', () => {
  const lock = { packages: { '': {}, 'node_modules/react': { version: '19.3.1', license: 'MIT' }, 'node_modules/vite': { version: '7.0.0', license: 'MIT', dev: true } } }
  assert.deepEqual(webPackages(lock), [['`react`', '19.3.1', 'MIT']])
  const maven = ['     (Apache License, Version 2.0) Spring AOP (org.springframework:spring-aop:7.1.1 - https://example.com)', '     (Apache License, Version 2.0) Spring Web (org.springframework:spring-web:7.1.1 - https://example.com)', '     (Apache License, Version 2.0) starter (org.springframework.boot:spring-boot-starter-web:4.2.1 - https://example.com)'].join('\n')
  assert.deepEqual(serverPackages(maven), [['`org.springframework`', '`spring-aop`, `spring-web`', '7.1.1', 'Apache-2.0']])
})
