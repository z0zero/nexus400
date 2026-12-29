#!/usr/bin/env node
/**
 * Checks the licence of every package that Nexus400 is built from, tested with or shipped with.
 *
 * Usage: node tools/quality/licences.mjs [THIRD-PARTY.txt]
 *
 * Reads the package-lock.json files, and the list that this command writes for the server:
 *   mvn -f server/pom.xml org.codehaus.mojo:license-maven-plugin:2.7.1:add-third-party
 * Ends with 1 when a package names no licence or none of those below. A package under a choice of licences needs one of them.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const LOCKS = ['web', 'tools/contracts', 'tools/quality/sourceorbit'].map((folder) => `${folder}/package-lock.json`)

/** Licences that allow use and distribution without a duty to publish the own source. */
const FREE = new Set(['0BSD', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BlueOak-1.0.0', 'CC-BY-4.0', 'CC0-1.0', 'ISC', 'MIT', 'MIT-0', 'OFL-1.1', 'Python-2.0', 'Unlicense', 'W3C-20150513'])
/** Weak copyleft: fine for a library that is used unchanged. */
const UNCHANGED = new Set(['EPL-1.0', 'EPL-2.0', 'IPL-1.0', 'LGPL-2.1-only', 'LGPL-2.1-or-later', 'MPL-2.0', 'GPL-2.0-with-classpath-exception'])

/** Many projects write the name of a licence by hand. Every spelling here was read in the lists of this project. */
const SPELLINGS = [
  [/^(the )?apache(-| software)?( license)?,?( version)?[- ]?2(\.0)?$|^ASL 2\.0$|^Apache-2\.0$/i, 'Apache-2.0'],
  [/^(the )?mit( license)?$/i, 'MIT'],
  [/^MIT-0$/i, 'MIT-0'],
  [/^(the )?(new |revised )?bsd[- ]3[- ]clause( license)?$|^(new|revised) bsd license$|^EDL 1\.0$|^eclipse distribution license( -)? v\.? ?1\.0$/i, 'BSD-3-Clause'],
  [/^(the )?bsd[- ]2[- ]clause( license)?$/i, 'BSD-2-Clause'],
  [/^EPL[- ]2\.0$|^eclipse public license( -)?,? v(ersion)?\.? ?2\.0$/i, 'EPL-2.0'],
  [/^EPL[- ]1\.0$|^eclipse public license( -)?,? v(ersion)?\.? ?1\.0$/i, 'EPL-1.0'],
  [/^IBM Public License Version 1\.0$/i, 'IPL-1.0'],
  [/^(gnu )?(lgpl|lesser general public license)[ ,-]*(v|version )?2\.1(-or-later)?$|^GNU Library General Public License v2\.1 or later$/i, 'LGPL-2.1-or-later'],
  [/^GPL2 w\/ CPE$|classpath exception/i, 'GPL-2.0-with-classpath-exception'],
  [/^(public domain, per )?creative commons cc0$|^CC0([- ]1\.0)?( universal)?$/i, 'CC0-1.0'],
  [/^(MPL|Mozilla Public License)[ ,-]*(version )?2\.0$/i, 'MPL-2.0'],
]

const named = (licence) => SPELLINGS.find(([spelling]) => spelling.test(licence.trim()))?.[1] ?? licence.trim()
const allowed = (licence) => FREE.has(licence) || UNCHANGED.has(licence)

/** An SPDX expression with AND, OR and brackets. Every part of an AND has to be allowed, and one of an OR. */
export function accepts(expression) {
  const text = expression.trim()
  const outer = text.startsWith('(') && text.endsWith(')') && !/^\([^()]*\).*\(/.test(text) ? text.slice(1, -1) : text
  const split = (word) => {
    const parts = ['']
    let depth = 0
    for (const token of outer.split(/(\(|\)|\s+)/)) {
      if (token === '(') depth += 1
      if (token === ')') depth -= 1
      if (depth === 0 && token === word) parts.push('')
      else parts[parts.length - 1] += token
    }
    return parts.map((part) => part.trim())
  }
  const choices = split('OR')
  if (choices.length > 1) return choices.some(accepts)
  const duties = split('AND')
  return duties.length > 1 ? duties.every(accepts) : allowed(outer)
}

/** Packages of one lock file as [name, licence]. */
export function fromLock(lock) {
  return Object.entries(lock.packages)
    .filter(([path, { link }]) => path && !link)
    .map(([path, { version, license, licenses }]) => [`${path.replace(/^.*node_modules\//, '')}@${version}`, named(license ?? licenses?.map(({ type }) => type).join(' OR ') ?? '')])
}

/** Lines such as "     (Apache License, Version 2.0) (MIT) Some name (group:artifact:1.2 - https://...)". Several licences are a choice. */
export function fromMaven(text) {
  return text.split('\n').flatMap((line) => {
    const id = line.match(/\(([\w.-]+:[\w.-]+:[\w.-]+) - /)?.[1]
    if (!id) return []
    const licences = []
    let rest = line.trim()
    for (let match = rest.match(/^\(((?:[^()]|\([^()]*\))*)\)\s+/); match; match = rest.match(/^\(((?:[^()]|\([^()]*\))*)\)\s+/)) {
      licences.push(match[1])
      rest = rest.slice(match[0].length)
    }
    return [[id, licences.map(named).join(' OR ')]]
  })
}

function main(list) {
  const packages = LOCKS.flatMap((lock) => fromLock(JSON.parse(readFileSync(join(ROOT, lock), 'utf8'))))
  if (list) {
    const maven = fromMaven(readFileSync(list, 'utf8'))
    if (!maven.length) throw new Error(`${list} lists no package`)
    packages.push(...maven)
  }
  const refused = packages.filter(([, licence]) => !accepts(licence))
  for (const [name, licence] of refused) console.error(`${name}: ${licence || 'names no licence'}`)
  const counts = Object.entries(Object.groupBy(packages, ([, licence]) => licence)).map(([licence, { length }]) => `${licence} ${length}`)
  console.log(`${packages.length} packages, ${refused.length} without an accepted licence.\n${counts.sort().join(', ')}`)
  process.exitCode = refused.length ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2])
