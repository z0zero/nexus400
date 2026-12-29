#!/usr/bin/env node
/**
 * Writes the lists of shipped packages in THIRD-PARTY-NOTICES.md.
 *
 * Usage: node tools/docs/notices.mjs [--check] SHIPPED.txt
 *
 * The packages of the web pages are the dependencies of web/package-lock.json that no tool is. Those of the server come from
 *   mvn -f server/pom.xml org.codehaus.mojo:license-maven-plugin:2.7.1:add-third-party \
 *       -Dlicense.excludedScopes=test,provided -Dlicense.thirdPartyFilename=SHIPPED.txt
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fromLock, fromMaven } from '../quality/licences.mjs'
import { keepBlock } from './block.mjs'

const row = (cells) => `| ${cells.join(' | ')} |`
const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n')
const code = (name) => `\`${name}\``

/** What the browser gets. Tools that only build or test the pages carry the mark dev in the lock file. */
export function webPackages(lock) {
  const packages = Object.fromEntries(Object.entries(lock.packages).filter(([, { dev, optional, devOptional }]) => !dev && !optional && !devOptional))
  return fromLock({ packages }).map(([name, licence]) => {
    const [, id, version] = /^(.+)@([^@]+)$/.exec(name)
    return [code(id), version, licence]
  })
}

/** Packages of one project share a group, a version and a licence, so they share a row. A starter holds no code. */
export function serverPackages(list) {
  const rows = new Map()
  for (const [id, licence] of fromMaven(list)) {
    const [group, artifact, version] = id.split(':')
    if (artifact.startsWith('spring-boot-starter')) continue
    const key = [group, version, licence].join(' ')
    rows.set(key, { group, version, licence, artifacts: [...(rows.get(key)?.artifacts ?? []), artifact] })
  }
  return [...rows.values()].map(({ group, version, licence, artifacts }) => [code(group), artifacts.map(code).join(', '), version, licence])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [list] = process.argv.slice(2).filter((option) => option !== '--check')
  if (!list) {
    console.error('Usage: node tools/docs/notices.mjs [--check] SHIPPED.txt')
    process.exit(2)
  }
  const lock = JSON.parse(readFileSync(fileURLToPath(new URL('../../web/package-lock.json', import.meta.url)), 'utf8'))
  const web = table(['Package', 'Version', 'Licence'], webPackages(lock))
  const server = table(['Group', 'Libraries', 'Version', 'Licence'], serverPackages(readFileSync(list, 'utf8')))
  keepBlock('THIRD-PARTY-NOTICES.md', 'shipped', `### Web pages\n\n${web}\n\n### Server\n\n${server}`, process.argv.includes('--check'))
}
