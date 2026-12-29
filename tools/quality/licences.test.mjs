import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accepts, fromLock, fromMaven } from './licences.mjs'

test('one licence of a choice is enough, every part of a combination is needed', () => {
  assert.ok(accepts('MIT'))
  assert.ok(accepts('(MIT OR GPL-3.0-only)'))
  assert.ok(accepts('MIT AND (GPL-3.0-only OR ISC)'))
  assert.ok(!accepts('MIT AND GPL-3.0-only'))
  assert.ok(!accepts('(MIT AND GPL-3.0-only) OR (AGPL-3.0-only)'))
})

test('an unknown, a strong copyleft and a missing licence are refused', () => {
  for (const licence of ['', 'UNLICENSED', 'GPL-3.0-only', 'AGPL-3.0-or-later', 'SEE LICENSE IN LICENSE', 'BUSL-1.1']) assert.ok(!accepts(licence), licence)
})

test('a lock file names its packages, not the project or its links', () => {
  const packages = {
    '': { name: 'project', license: 'MIT' },
    'node_modules/one': { version: '1.0.0', license: 'ISC' },
    'node_modules/one/node_modules/@scope/two': { version: '2.0.0' },
    'node_modules/linked': { link: true },
    'node_modules/old': { version: '0.1.0', licenses: [{ type: 'MIT' }, { type: 'X11' }] },
  }
  assert.deepEqual(fromLock({ packages }), [['one@1.0.0', 'ISC'], ['@scope/two@2.0.0', ''], ['old@0.1.0', 'MIT OR X11']])
})

test('the names that Maven projects give their licences are read', () => {
  const list = `
Lists of 3 third-party dependencies.
     (Apache License, Version 2.0) Byte Buddy (without dependencies) (net.bytebuddy:byte-buddy:1.18.17 - https://bytebuddy.net/byte-buddy)
     (EPL 2.0) (GPL2 w/ CPE) Jakarta Annotations API (jakarta.annotation:jakarta.annotation-api:3.0.0 - https://projects.eclipse.org)
     (Some House License) Tool (org.example:tool:1.0 - no url defined)`
  const packages = fromMaven(list)
  assert.deepEqual(packages.map(([id]) => id), ['net.bytebuddy:byte-buddy:1.18.17', 'jakarta.annotation:jakarta.annotation-api:3.0.0', 'org.example:tool:1.0'])
  assert.deepEqual(packages.map(([, licence]) => accepts(licence)), [true, true, false])
})
