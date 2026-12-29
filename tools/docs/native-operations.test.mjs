import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseCl } from '../rpgcheck/src/cl/parser.mjs'
import { readMarkdown } from './markdown.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const source = readFileSync(join(root, 'docs/native-operations.md'), 'utf8')
const { commands: KNOWN } = JSON.parse(readFileSync(join(root, 'tools/rpgcheck/data/cl-commands.json'), 'utf8'))

/** The shell commands of one section, up to the next heading of any level. */
function shellOf(heading) {
  const lines = source.split('\n')
  const start = lines.indexOf(heading) + 1
  assert.ok(start > 0, `${heading} is missing`)
  const end = lines.findIndex((line, index) => index >= start && /^#{2,} /.test(line))
  return readMarkdown(lines.slice(start, end).join('\n')).code.filter(({ block }) => block).map(({ text }) => text).join('\n')
}

/** Runs shell commands as written, with a stand-in for the PASE command system, and returns what it was asked to do. */
function asked(script) {
  const folder = mkdtempSync(join(tmpdir(), 'native-operations-'))
  try {
    writeFileSync(join(folder, 'system'), '#!/bin/sh\nprintf \'%s\\n\' "$1" >> "$ASKED"\n')
    chmodSync(join(folder, 'system'), 0o755)
    writeFileSync(join(folder, 'asked'), '')
    execFileSync('sh', ['-eu', '-c', script], { cwd: join(root, 'native/ibmi'), env: { PATH: `${folder}:${process.env.PATH}`, HOME: folder, ASKED: join(folder, 'asked') } })
    return readFileSync(join(folder, 'asked'), 'utf8').trim().split('\n')
  } finally {
    rmSync(folder, { recursive: true })
  }
}

/** Names of commands and keywords that the CL reference does not have. */
function unknown(line) {
  const problems = []
  const { commands } = parseCl(line, 'docs/native-operations.md', { error: (_, __, text) => problems.push(text) })
  for (const { name, parms } of commands) {
    const keywords = KNOWN[name]?.map(({ keyword }) => keyword)
    if (!keywords) problems.push(`${name} is no command`)
    else for (const { kw } of parms) if (kw && !keywords.includes(kw)) problems.push(`${name} has no ${kw}`)
  }
  return problems
}

/** Libraries of a command, apart from those that every system has for this purpose. */
const librariesIn = (line) => [...line.replace(/'[^']*\/[^']*'/g, '').matchAll(/([A-Z][A-Z0-9_]*)\/[A-Z]/g)].map(([, library]) => library)

test('an installation on a shared system stays in its own libraries', () => {
  const commands = asked(shellOf('### On a shared system: libraries of your own'))
  assert.ok(commands.some((line) => line.includes('/NXBUILD)')), 'nothing was built')
  assert.deepEqual(commands.flatMap(unknown), [])
  const own = new Set(commands.flatMap((line) => /^CRTLIB LIB\((\w+)\)|create schema (\w+)|PARM\(.*\('(\w+)' \(\*CHAR 10\)\) \('(\w+)' \(\*CHAR 10\)\) \('/.exec(line)?.slice(1).filter(Boolean) ?? []))
  assert.deepEqual([...new Set(commands.flatMap(librariesIn))].filter((library) => !own.has(library)), [])
  assert.deepEqual(commands.filter((line) => /\b(NEXUS400|NXDATA|NXSPIKELIB|QGPL)\b/.test(line)), [])
})

test('the smallest run needs one library and creates none', () => {
  const commands = asked(shellOf('### With one library and nothing else'))
  assert.deepEqual(commands.flatMap(unknown), [])
  assert.deepEqual(commands.filter((line) => /CRTLIB|create schema/i.test(line)), [])
  assert.equal(new Set(commands.flatMap(librariesIn)).size, 1)
  for (const program of ['NXSPIKE', 'NXRULET']) assert.ok(commands.some((line) => line.startsWith('CALL ') && line.includes(program)), program)
})
