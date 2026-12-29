import assert from 'node:assert/strict'
import { test } from 'node:test'
import { check } from './check.mjs'
import { readMarkdown, sentences } from './markdown.mjs'

const MATRIX = '# Evidence\n\n| Claim | Status |\n| --- | --- |\n| Transfers balance | LOCALLY VERIFIED |\n'

/** A small repository with one document under test. */
function problemsOf(text, { others = {}, native = { match: 0, differs: 0 }, written = [] } = {}) {
  const contents = {
    'README.md': text,
    'docs/evidence.md': MATRIX,
    'docs/setup.md': '# Setup\n\n## Ports and `settings`\n\n## Clean up\n\n## Clean up\n',
    'docs/images/form.webp': '',
    'evidence/parity/native.json': JSON.stringify({ summary: native }),
    'evidence/tests/web.json': '{}',
    'tools/contracts/package.json': '{"scripts":{"validate":""}}',
    'web/package.json': '{"scripts":{"build":""}}',
    ...others,
  }
  return check({ files: Object.keys(contents), read: (file) => contents[file], isWritten: (path) => written.includes(path) }).problems
}

test('links to files, folders and headings are followed', () => {
  assert.deepEqual(problemsOf('[a](docs/setup.md) [b](docs/) [c](docs/setup.md#ports-and-settings) [d](docs/setup.md#clean-up-1) [e](https://example.com/none) ![Form](docs/images/form.webp)'), [])
  assert.deepEqual(problemsOf('# Top\n\n[here](#top) [`code`](docs/setup.md "with a title")'), [])
})

test('a wrong link, a wrong anchor and a picture without a text are found with their line', () => {
  assert.deepEqual(problemsOf('one\n[a](docs/none.md)\n[b](docs/setup.md#port)\n![](docs/images/form.webp)\n<img src="docs/images/none.webp" alt="Form">'), [
    'README.md:2: the link docs/none.md leads nowhere',
    'README.md:3: docs/setup.md has no heading for #port',
    'README.md:4: the picture docs/images/form.webp has no text for people who do not see it',
    'README.md:5: the link docs/images/none.webp leads nowhere',
  ])
  assert.deepEqual(problemsOf('ok', { others: { 'docs/deep/one.md': '[up](../setup.md)\n[wrong](setup.md)\n\n[ref]: ../none.md' } }), ['docs/deep/one.md:2: the link setup.md leads nowhere', 'docs/deep/one.md:4: the link ../none.md leads nowhere'])
})

test('a link inside code is no link', () => assert.deepEqual(problemsOf('`[a](none.md)`\n\n```\n[b](none.md)\n```'), []))

test('named files, folders and npm scripts have to exist', () => {
  assert.deepEqual(problemsOf('`docs/setup.md` `docs/` `docs/*.md` `docs/{setup,evidence}.md` `evidence/tests/SUITE.json` `docs/<name>.md` `other/thing.md`\n\n```\nnpm run build\nnpm run validate --prefix tools/contracts\n```'), [])
  assert.deepEqual(problemsOf('`docs/none.md`\n`docs/*.html`\n\n```\ncat web/none.json\nnpm run none\nnpm run build --prefix tools/contracts\n```'), [
    'README.md:1: docs/none.md does not exist',
    'README.md:2: docs/*.html does not exist',
    'README.md:5: web/none.json does not exist',
    'README.md:6: web has no npm script none',
    'README.md:7: tools/contracts has no npm script build',
  ])
})

test('a file that a build writes counts, and a document may name its neighbours', () => {
  assert.deepEqual(problemsOf('`web/dist`', { written: ['web/dist'] }), [])
  assert.deepEqual(problemsOf('ok', { others: { 'tools/one/README.md': '`src/a.mjs`\n`src/b.mjs`', 'tools/one/src/a.mjs': '' } }), ['tools/one/README.md:2: src/b.mjs does not exist'])
})

test('the evidence matrix knows five labels', () => {
  const matrix = (status) => ({ others: { 'docs/evidence.md': MATRIX.replace('LOCALLY VERIFIED', status) } })
  for (const status of ['VERIFIED', 'STATICALLY REVIEWED', 'NATIVE VERIFICATION PENDING', 'BLOCKED']) assert.deepEqual(problemsOf('ok', matrix(status)), [], status)
  assert.deepEqual(problemsOf('ok', matrix('Done')), ['docs/evidence.md:5: the status Done is none of the five labels'])
  assert.deepEqual(problemsOf('ok', matrix('')), ['docs/evidence.md:5: the status (empty) is none of the five labels'])
  assert.deepEqual(problemsOf('ok', { others: { 'docs/evidence.md': 'no table' } }), ['docs/evidence.md:1: the evidence matrix has no table with a column Status'])
})

test('a status with several labels is read label by label', () => {
  const matrix = (subject, status) => ({ others: { 'docs/evidence.md': `| Requirement | Status and scope | Evidence |\n| --- | --- | --- |\n| ${subject} | ${status} | [native](parity/native.json) |`, 'docs/parity/native.json': '' } })
  const wrong = ['docs/evidence.md:3: something about IBM i is called verified, but no run on one is recorded']
  assert.deepEqual(problemsOf('ok', matrix('One contract', 'LOCALLY VERIFIED: reference, simulation. STATICALLY REVIEWED: IBM i')), [])
  assert.deepEqual(problemsOf('ok', matrix('One contract', 'STATICALLY REVIEWED: reference. LOCALLY VERIFIED: simulation, IBM i')), wrong)
  assert.deepEqual(problemsOf('ok', matrix('Native build', 'LOCALLY VERIFIED: order. NATIVE VERIFICATION PENDING: compile')), wrong)
  assert.deepEqual(problemsOf('ok', matrix('One contract', 'Mostly. LOCALLY VERIFIED: reference')), ['docs/evidence.md:3: the status Mostly. LOCALLY VERIFIED: reference is none of the five labels'])
})

test('nobody invents a sixth label', () => {
  assert.deepEqual(problemsOf('The server is FULLY VERIFIED.'), ['README.md:1: FULLY VERIFIED is none of the five labels'])
})

test('nothing about IBM i is verified before a run is recorded', () => {
  const wrong = 'something about IBM i is called verified, but no run on one is recorded'
  for (const claim of ['The programs on IBM i are VERIFIED.', '| The RPG programs | **LOCALLY VERIFIED** |\n| --- | --- |\n| Interpreted RPG, without an IBM i | LOCALLY VERIFIED |', 'The native engine\nis LOCALLY VERIFIED.']) {
    assert.equal(problemsOf(claim).length, 1, claim)
    assert.ok(problemsOf(claim)[0].endsWith(wrong), claim)
    assert.deepEqual(problemsOf(claim, { native: { match: 68, differs: 0 } }), [], claim)
  }
  for (const claim of ['The Java server is LOCALLY VERIFIED. IBM i is NATIVE VERIFICATION PENDING.', 'The server in native mode without an IBM i is LOCALLY VERIFIED.', 'The RPG programs are STATICALLY REVIEWED.', 'The texts are LOCALLY VERIFIED, but no native speaker read them.', 'The labels are VERIFIED, LOCALLY VERIFIED and NATIVE VERIFICATION PENDING, which needs an IBM i.']) assert.deepEqual(problemsOf(claim), [], claim)
})

test('a missing matrix is reported', () => {
  const files = { 'README.md': 'ok', 'evidence/parity/native.json': '{"summary":{"match":0,"differs":0}}' }
  assert.deepEqual(check({ files: Object.keys(files), read: (file) => files[file], isWritten: () => false }).problems, ['docs/evidence.md:1: the evidence matrix is missing'])
})

test('sentences keep the line on which they begin', () => {
  const { prose } = readMarkdown('# Title\n\nOne is\nshort. Two\nis not.\n- three\n- four')
  assert.deepEqual(sentences(prose).map(({ line, text }) => [line, text]), [[1, '# Title'], [3, 'One is short.'], [4, 'Two is not.'], [6, '- three'], [7, '- four']])
})
