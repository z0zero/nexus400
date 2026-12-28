import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The one description of the site. The local server and the check read it, so both see what a deployment would apply. */
export const site = JSON.parse(readFileSync(fileURLToPath(new URL('../../vercel.json', import.meta.url)), 'utf8'))

export const outputDirectory = fileURLToPath(new URL(`../../${site.outputDirectory}`, import.meta.url))

/** Only plain groups are used in the sources. A named parameter would need the matcher of the host, so it is refused here. */
function matcher(source) {
  if (/[:*+]\w|\/:/.test(source)) throw new Error(`The source ${source} needs a matcher this server does not have.`)
  return new RegExp(`^${source}$`)
}

const rules = site.headers.map(({ source, headers }) => ({ matches: matcher(source), headers }))

/** Headers of one path. Two rules for the same header would depend on the order of the host, so that is an error. */
export function headersOf(path) {
  const found = new Map()
  for (const { matches, headers } of rules) {
    if (!matches.test(path)) continue
    for (const { key, value } of headers) {
      if (found.has(key)) throw new Error(`${path} gets ${key} twice.`)
      found.set(key, value)
    }
  }
  return found
}
