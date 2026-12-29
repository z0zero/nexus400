#!/usr/bin/env node
/**
 * Checks what the documents say against the repository.
 *
 * Usage: node tools/docs/check.mjs
 *
 *   links     every relative link and anchor of every Markdown file leads somewhere, and every picture has a text
 *   names     every npm script, file and folder that a code span or a command block names exists
 *   labels    the evidence matrix uses the five labels of docs/adr/0002 and no other, and nobody invents a sixth
 *   IBM i     nothing about IBM i is called VERIFIED or LOCALLY VERIFIED before evidence/parity/native.json holds a run
 *
 * Addresses of other sites are not opened. Ends with 1 when something is wrong.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readMarkdown, sentences } from './markdown.mjs'

const MATRIX = 'docs/evidence.md'
const LABELS = ['VERIFIED', 'LOCALLY VERIFIED', 'STATICALLY REVIEWED', 'NATIVE VERIFICATION PENDING', 'BLOCKED']
const RAN = ['VERIFIED', 'LOCALLY VERIFIED']
/** Without --prefix a command of npm belongs to the web application. */
const NPM_HOME = 'web'

/** The files of a checkout. Tests use a few invented ones instead. */
export function checkout(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  const files = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter((file) => file && existsSync(join(root, file)))
  return {
    files,
    read: (file) => readFileSync(join(root, file), 'utf8'),
    /** True for what a build, a test or a run writes and Git ignores. */
    isWritten: (path) => [path, `${path}/`].some((name) => spawnSync('git', ['check-ignore', '--quiet', '--no-index', name], { cwd: root }).status === 0),
  }
}

function placesOf(files) {
  const places = new Set(['.'])
  for (const file of files) for (let path = file; path !== '.'; path = posix.dirname(path)) places.add(path)
  return places
}

/** Reads "*", "{a,b}" and a name in capitals such as PROFILE.json, which stands for any name. */
const matcher = (pattern) => new RegExp(`^${pattern.replace(/[.+?^$()|[\]\\]/g, '\\$&').replace(/\{([^}]*)\}/g, (_, names) => `(${names.replaceAll(',', '|')})`).replaceAll('*', '[^/]*')}$`)

function linkProblems({ path, page, places, pageOf }) {
  const problems = []
  for (const { line, target, image, text } of page.links) {
    if (image && !text) problems.push([line, `the picture ${target} has no text for people who do not see it`])
    if (/^[a-z][a-z+.-]*:/i.test(target)) continue
    const [file, anchor] = target.split('#')
    const place = file ? posix.normalize(posix.join(posix.dirname(path), decodeURI(file))).replace(/\/$/, '') : path
    if (!places.has(place)) problems.push([line, `the link ${target} leads nowhere`])
    else if (anchor !== undefined && !pageOf(place)?.anchors.has(anchor)) problems.push([line, `${place} has no heading for #${anchor}`])
  }
  return problems
}

/** Words that name a file or folder: they begin with a part of the repository, or with a neighbour of the document. */
function pathsIn(text) {
  return text.split(/[\s'"`;()=:]+|,(?![^{]*\})/).map((word) => word.replace(/^\.\//, '').replace(/[.]$/, '')).filter((word) => /^[\w.@{][\w.@{}*,/-]*$/.test(word) && /[/.]/.test(word))
}

function nameProblems({ path, page, places, repository }) {
  const problems = []
  const known = [...places]
  const home = posix.dirname(path)
  const exists = (place) => {
    const pattern = place.replace(/(?<=\/)[A-Z]+(?=\.\w+$)/, '*')
    return places.has(place) || (/[*{]/.test(pattern) && known.some((one) => matcher(pattern).test(one)))
  }
  for (const { line, text } of page.code) {
    for (const [, name] of text.matchAll(/\bnpm run (?!-)([\w:.-]+)/g)) {
      const folder = /--prefix[ =](\S+)/.exec(text)?.[1] ?? NPM_HOME
      const manifest = `${folder}/package.json`
      if (!places.has(manifest) || JSON.parse(repository.read(manifest)).scripts?.[name] === undefined) problems.push([line, `${folder} has no npm script ${name}`])
    }
    for (const word of pathsIn(text)) {
      const wanted = word.replace(/\/$/, '')
      const [first] = wanted.split('/')
      const candidates = ['.', home].filter((folder) => places.has(posix.join(folder, first))).map((folder) => posix.join(folder, wanted))
      if (candidates.length && !candidates.some((place) => exists(place) || repository.isWritten(place))) problems.push([line, `${word} does not exist`])
    }
  }
  return problems
}

const labelsIn = (text) => [...text.matchAll(/\b[A-Z]{2,}(?: [A-Z]{2,})*\b/g)].map(([words]) => words).filter((words) => /VERIFIED|VERIFICATION|REVIEWED/.test(words) || words === 'BLOCKED')

/** A claim about the native side. One that says "without an IBM i" may speak of the native mode of the server, but never of RPG. */
function isNative(text) {
  if (/\b(?:RPG|CL|DDS)\b|\bDb2 for i\b/.test(text)) return true
  return !/\b(?:without|no) (?:an |any )?IBM i\b/i.test(text) && /\bIBM i\b|\bnative\b(?! speaker)/i.test(text)
}

const statusColumn = ({ head }) => head.findIndex((name) => /^(status|label)\b/i.test(name))
/** Before each label. LOCALLY VERIFIED is one label, not two. */
const LABEL_BEGINS = new RegExp(`(?<![A-Z] )(?=\\b(?:${LABELS.join('|')})\\b)`)

/** The claims of a table. A status cell may give each label its own scope: "LOCALLY VERIFIED: reference. BLOCKED: a public address". */
function claimsOf(table) {
  const column = statusColumn(table)
  return table.rows.flatMap(({ line, cells }) => {
    if (column < 0) return [{ line, text: cells.join(' | ') }]
    const subject = cells.slice(0, column).join(' | ')
    return (cells[column] ?? '').split(LABEL_BEGINS).map((part) => ({ line, text: `${subject} | ${part}` }))
  })
}

function matrixProblems({ tables }) {
  const found = tables.filter((table) => statusColumn(table) >= 0)
  if (!found.length) return [[1, 'the evidence matrix has no table with a column Status']]
  return found.flatMap((table) => {
    const statuses = table.rows.map(({ line, cells }) => ({ line, status: cells[statusColumn(table)]?.replaceAll('*', '') || '(empty)' }))
    return statuses.filter(({ status }) => !LABELS.some((label) => status.startsWith(label))).map(({ line, status }) => [line, `the status ${status} is none of the five labels`])
  })
}

function labelProblems({ path, page, hasNativeRun }) {
  const problems = path === MATRIX ? matrixProblems(page) : []
  for (const { line, text } of [...sentences(page.prose), ...page.tables.flatMap(claimsOf)]) {
    const labels = new Set(labelsIn(text))
    for (const label of labels) if (!LABELS.includes(label)) problems.push([line, `${label} is none of the five labels`])
    // A sentence with three labels or more explains them. It claims nothing.
    if (hasNativeRun || labels.size > 2 || !RAN.some((label) => labels.has(label))) continue
    if (isNative(LABELS.reduceRight((rest, label) => rest.replaceAll(label, ''), text))) problems.push([line, 'something about IBM i is called verified, but no run on one is recorded'])
  }
  return problems
}

/** All problems as "file:line: text", in the order of the files. */
export function check(repository) {
  const places = placesOf(repository.files)
  const pages = new Map(repository.files.filter((file) => file.endsWith('.md')).sort().map((path) => [path, readMarkdown(repository.read(path))]))
  const { match, differs } = JSON.parse(repository.read('evidence/parity/native.json')).summary
  const shared = { places, repository, pageOf: (path) => pages.get(path), hasNativeRun: match + differs > 0 }
  const problems = pages.has(MATRIX) ? [] : [`${MATRIX}:1: the evidence matrix is missing`]
  for (const [path, page] of pages) {
    const found = [linkProblems, nameProblems, labelProblems].flatMap((look) => look({ path, page, ...shared }))
    problems.push(...found.sort(([left], [right]) => left - right).map(([line, text]) => `${path}:${line}: ${text}`))
  }
  return { documents: pages.size, problems }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { documents, problems } = check(checkout(fileURLToPath(new URL('../..', import.meta.url))))
  for (const problem of problems) console.error(problem)
  console.log(`${documents} documents, ${problems.length} problems`)
  process.exitCode = problems.length ? 1 : 0
}
