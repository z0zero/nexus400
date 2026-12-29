import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NOTICES, noticesOf } from '../../vite.notices'

it('allows the style element of the page in the content security policy of the image', () => {
  const [, style = ''] = /<style>([\s\S]*?)<\/style>/.exec(readFileSync('index.html', 'utf8')) ?? []
  // The build writes it without the spaces.
  const built = style.trim().replace(/,\s+/g, ',')
  const hash = createHash('sha256').update(built).digest('base64')
  expect(readFileSync('../deploy/web/nginx.conf', 'utf8')).toContain(`'sha256-${hash}'`)
})

describe('the licences of the packages in the pages', () => {
  const inPages = ['react/index.js', 'react-dom/client.js', 'react-dom/cjs/react-dom-client.production.js', 'scheduler/index.js', '@fontsource-variable/red-hat-text/index.css'].map((file) => join(process.cwd(), 'node_modules', file))

  let site: string
  beforeEach(() => {
    site = mkdtempSync(join(tmpdir(), 'nexus400-site-'))
    for (const name of ['index.html', '404.html']) writeFileSync(join(site, name), '<!doctype html><title>x</title>')
    writeFileSync(join(site, 'sw.js'), 'const FILES = []')
    cpSync('public/licenses', join(site, 'licenses'), { recursive: true })
  })
  afterEach(() => rmSync(site, { recursive: true }))
  const check = () => spawnSync('node', ['../tools/site/check.mjs', site], { encoding: 'utf8' })

  it('are collected once per text, with every package that has it', () => {
    const text = noticesOf([...inPages, join(process.cwd(), 'src/main.tsx'), '\0vite/preload-helper.js', '\0rolldown/runtime.js'])
    expect(text).toMatch(/^react 19\.\S+\nreact-dom 19\.\S+\nscheduler \S+\n\nMIT License\n/)
    expect(text.match(/Copyright \(c\) Meta Platforms/g)).toHaveLength(1)
    expect(text).toContain('The above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.')
    // Vite adds code of its own under this name. What its command contains is not in the pages.
    expect(text).toMatch(/\nvite \d\S+\n\n# Vite core license\n/)
    expect(text).not.toContain('Bundled dependencies')
    expect(text).toMatch(/\nrolldown \d\S+\n\nMIT License\n/)
    // The fonts have a file of their own.
    expect(text).not.toContain('Open Font License')
  })

  it('stop the build when a package has none', () => {
    const bare = join(site, 'node_modules/bare')
    mkdirSync(bare, { recursive: true })
    expect(() => noticesOf([join(bare, 'index.js')])).toThrow('bare goes into the pages, but its package holds no licence.')
    expect(() => noticesOf(['\0another/helper.js'])).toThrow('another/helper.js goes into the pages, but nobody said whose it is.')
  })

  it('are missed by the check of the site', () => {
    const without = check()
    expect([without.status, without.stderr.trim().split('\n')]).toEqual([1, ['react', 'react-dom', 'scheduler'].map((name) => `The licence of ${name} is not in licenses/.`)])
    writeFileSync(join(site, NOTICES), noticesOf(inPages))
    expect(check()).toMatchObject({ status: 0, stderr: '' })
    mkdirSync(join(site, 'assets'))
    writeFileSync(join(site, 'assets/index-12345678.js'), 'new Event("vite:preloadError");e((t={exports:{}}).exports,t)')
    writeFileSync(join(site, 'sw.js'), 'const FILES = ["./assets/index-12345678.js"]')
    expect(check().stderr.trim().split('\n')).toEqual(['vite', 'rolldown'].map((name) => `The licence of ${name} is not in licenses/.`))
    writeFileSync(join(site, NOTICES), noticesOf([...inPages, '\0vite/preload-helper.js', '\0rolldown/runtime.js']))
    expect(check()).toMatchObject({ status: 0, stderr: '' })
  })
})
