import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeConfig, type Plugin } from 'vite'
import base from './vite.config'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** Files the browser asks for only when something is wrong or when a person opens them on purpose. */
const NOT_KEPT = /^(404\.(html|css)|licenses\/)/

/** Writes the worker that keeps the application for a visit without a network. Its version is the hash of what it keeps. */
function offline(): Plugin {
  let out = ''
  return {
    name: 'nexus400-offline',
    // After the plugin of Vite that writes the page.
    enforce: 'post',
    configResolved: ({ root, build }) => {
      out = join(root, build.outDir)
    },
    generateBundle(_, bundle) {
      const publicFiles = readdirSync(at('./public'), { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isFile() ? [relative(at('./public'), join(entry.parentPath, entry.name)).split(sep).join('/')] : []))
      const files = [...Object.keys(bundle).filter((name) => name !== 'index.html'), ...publicFiles.filter((name) => !NOT_KEPT.test(name))].sort()
      const page = bundle['index.html']
      if (page?.type !== 'asset') this.error(`The page is missing in ${out}.`)
      const version = createHash('sha256').update(page.source).update(files.join('\n')).digest('hex').slice(0, 12)
      const source = readFileSync(at('../tools/site/worker.js'), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files.map((name) => `./${name}`)]))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

/** The static site: the simulation alone, without a login or a server behind it. */
export default mergeConfig(base, {
  plugins: [offline()],
  define: { 'import.meta.env.VITE_NEXUS_MODE': '"simulation"', 'import.meta.env.VITE_NEXUS_OFFLINE': '"1"' },
})
