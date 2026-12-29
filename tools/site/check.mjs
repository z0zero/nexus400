#!/usr/bin/env node
// Checks a built site against the policy of vercel.json. The build runs it, so a site that would break its own policy is never published.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { headersOf, outputDirectory } from './config.mjs'

const root = process.argv[2] ?? outputDirectory
const problems = []
const files = readdirSync(root, { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isFile() ? [relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')] : []))
const read = (name) => readFileSync(join(root, name), 'utf8')
const directive = (path, name) => (headersOf(path).get('Content-Security-Policy') ?? '').split('; ').find((part) => part.startsWith(`${name} `)) ?? ''

for (const name of ['index.html', '404.html', 'sw.js']) if (!files.includes(name)) problems.push(`${name} is missing.`)

for (const name of files.filter((file) => file.endsWith('.html'))) {
  const page = read(name).replace(/<!--.*?-->/gs, '')
  for (const [, attributes, text] of page.matchAll(/<script\b([^>]*)>(.*?)<\/script>/gs)) if (!/\bsrc=/.test(attributes) || text.trim()) problems.push(`${name} has an inline script.`)
  for (const [, text] of page.matchAll(/<style\b[^>]*>(.*?)<\/style>/gs)) {
    const hash = `'sha256-${createHash('sha256').update(text).digest('base64')}'`
    if (!directive(`/${name}`, 'style-src').includes(hash)) problems.push(`${name} has a style the policy does not know: ${hash}`)
  }
  if (/\s(?:style|on[a-z]+)=/i.test(page)) problems.push(`${name} has an inline style or handler.`)
  if (/(?:src|href)="(?:https?:)?\/\//.test(page)) problems.push(`${name} loads something from another origin.`)
}

for (const name of files.filter((file) => file.startsWith('assets/'))) {
  if (!/-[\w-]{8}\.\w+$/.test(name)) problems.push(`${name} is cached for a year but has no hash in its name.`)
  if (name.endsWith('.map')) problems.push(`${name} is a source map.`)
}

// What the worker keeps has to exist, and the application has to be complete without a network.
const kept = new Set(JSON.parse(/const FILES = (\[.*\])/.exec(read('sw.js'))?.[1] ?? '[]').map((name) => name.slice(2) || 'index.html'))
for (const name of kept) if (!files.includes(name)) problems.push(`The worker keeps ${name}, which does not exist.`)
for (const name of files) if (name.startsWith('assets/') && !kept.has(name)) problems.push(`The worker does not keep ${name}.`)

// Whoever passes the site on passes on the notices. The lock file says which packages are in it, so the build cannot forget one.
const web = fileURLToPath(new URL('../../web/', import.meta.url))
const words = (text) => text.replace(/\s+/g, ' ').trim()
const notices = files.filter((file) => file.startsWith('licenses/')).map((name) => words(read(name)))
for (const [path, { dev, optional, devOptional }] of Object.entries(JSON.parse(readFileSync(join(web, 'package-lock.json'), 'utf8')).packages)) {
  if (!path || dev || optional || devOptional) continue
  const licence = words(readFileSync(join(web, path, 'LICENSE'), 'utf8'))
  if (!notices.some((notice) => notice.includes(licence))) problems.push(`The licence of ${path.split('node_modules/').at(-1)} is not in licenses/.`)
}
// The build tools are development packages, but some of their code is in the scripts. These words are in the code and in the licence.
const TOOLS = { vite: ['vite:preloadError', 'Vite contributors'], rolldown: ['={exports:{}}).exports', 'VoidZero Inc. & Contributors'] }
for (const [tool, [code, owner]] of Object.entries(TOOLS)) {
  if (files.some((name) => name.endsWith('.js') && read(name).includes(code)) && !notices.some((notice) => notice.includes(owner))) problems.push(`The licence of ${tool} is not in licenses/.`)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
const size = files.reduce((sum, name) => sum + statSync(join(root, name)).size, 0)
console.log(`Site of ${files.length} files, ${(size / 1000).toFixed(0)} kB before compression, matches its policy.`)
