import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

export const NOTICES = 'licenses/packages.txt'

/** The font files are not scripts. Their licence is a file of its own, which the build copies. */
const FONTS = readFileSync(join(import.meta.dirname, 'public/licenses/red-hat-fonts-OFL-1.1.txt'), 'utf8')

/** The build tools bring a little code of their own, for loading parts of the pages and older modules. These modules have no path. */
const TOOLS = /^\0(vite|rolldown)\//
const pathOf = (module: string) => {
  const [, tool] = TOOLS.exec(module) ?? []
  if (!tool && module.startsWith('\0')) throw new Error(`${module.slice(1)} goes into the pages, but nobody said whose it is.`)
  return tool ? `${join(import.meta.dirname, 'node_modules', tool)}/` : module
}

/** The folder and the name of the package a module comes from. A package inside another one is the inner one. */
const packageOf = (module: string) => /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(pathOf(module))

/** The licence of Vite goes on with those of the packages in its command, which is not in the pages. */
const own = (licence: string) => licence.split(/^# Licenses of bundled dependencies$/m)[0]!.trim()

/** The licence of every package whose modules are given. Packages with the same text share it. */
export function noticesOf(modules: Iterable<string>): string {
  const folders = new Map([...modules].flatMap((module) => {
    const [, folder, name] = packageOf(module) ?? []
    return folder && name ? [[folder, name] as const] : []
  }))
  const texts = new Map<string, string[]>()
  for (const [folder, name] of folders) {
    const file = readdirSync(folder).find((entry) => /^licen[cs]e(\.\w+)?$/i.test(entry))
    if (!file) throw new Error(`${name} goes into the pages, but its package holds no licence.`)
    const text = own(readFileSync(join(folder, file), 'utf8'))
    if (text === FONTS.trim()) continue
    const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version: string }
    texts.set(text, [...(texts.get(text) ?? []), `${name} ${version}`])
  }
  return [...texts].map(([text, names]) => `${names.sort().join('\n')}\n\n${text}\n`).join(`\n${'-'.repeat(72)}\n\n`)
}

/** Delivers the licences of the packages with the pages. The minifier removes them from the scripts. */
export const notices = (): Plugin => ({
  name: 'nexus400-notices',
  apply: 'build',
  generateBundle(_, bundle) {
    this.emitFile({ type: 'asset', fileName: NOTICES, source: noticesOf(Object.values(bundle).flatMap((file) => (file.type === 'chunk' ? file.moduleIds : []))) })
  },
})
