import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('allows the style element of the page in the content security policy of the image', () => {
  const [, style = ''] = /<style>([\s\S]*?)<\/style>/.exec(readFileSync('index.html', 'utf8')) ?? []
  // The build writes it without the spaces.
  const built = style.trim().replace(/,\s+/g, ',')
  const hash = createHash('sha256').update(built).digest('base64')
  expect(readFileSync('../deploy/web/nginx.conf', 'utf8')).toContain(`'sha256-${hash}'`)
})
