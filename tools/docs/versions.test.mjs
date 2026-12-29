import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const semver = createRequire(new URL('web/package.json', root))('semver')
const { packages } = JSON.parse(read('web/package-lock.json'))

/** Packages of the lock file that a version of Node.js is too old or too odd for. */
const refusing = (version, names = Object.keys(packages)) => names.filter((name) => packages[name].engines?.node && !semver.satisfies(version, packages[name].engines.node))

test('every installed package accepts the Node.js that the documents name for tests and tools', () => {
  const { node } = JSON.parse(read('web/package.json')).engines
  assert.equal(packages[''].engines.node, node)
  const lowest = node.split('||').map((range) => semver.minVersion(range).version)
  for (const version of lowest) assert.deepEqual(refusing(version), [], version)
  for (const document of ['docs/setup.md', 'web/README.md']) assert.ok(read(document).includes(`${lowest[0]} or later`), `${document} does not name ${lowest[0]}`)
})

test('the pages can be built with the older Node.js that the documents name for a look', () => {
  assert.deepEqual(refusing('22.12.0', ['node_modules/vite', 'node_modules/@vitejs/plugin-react', 'node_modules/typescript']), [])
  for (const document of ['README.md', 'docs/setup.md', 'web/README.md']) assert.ok(read(document).includes('22.12 or later'), document)
})
