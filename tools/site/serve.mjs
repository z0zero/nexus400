#!/usr/bin/env node
// Serves the built site the way the static host would: headers of vercel.json, compression, and 404.html for the rest.
// usage: node tools/site/serve.mjs [--port 4500] [--dir web/dist]
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { headersOf, outputDirectory } from './config.mjs'

const { values } = parseArgs({ options: { port: { type: 'string', default: '4500' }, dir: { type: 'string', default: outputDirectory } } })
const root = resolve(values.dir)
const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}

if (!existsSync(join(root, 'index.html'))) {
  console.error(`No site in ${root}. Run "npm run build:site" in web first.`)
  process.exit(1)
}

/** The file of a path, or nothing when the path leaves the site or names no file. */
function fileOf(path) {
  const file = resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`)
  return file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile() ? file : undefined
}

const bodies = new Map()
function bodyOf(file, encoding) {
  const key = `${encoding} ${file} ${statSync(file).mtimeMs}` // a new build can come while the server runs
  if (!bodies.has(key)) {
    const plain = readFileSync(file)
    bodies.set(key, encoding === 'br' ? brotliCompressSync(plain) : encoding === 'gzip' ? gzipSync(plain) : plain)
  }
  return bodies.get(key)
}

const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  let path
  try {
    path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
  } catch {
    response.writeHead(400).end()
    return
  }
  const found = fileOf(path)
  const file = found ?? join(root, '404.html')
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  const accepted = String(request.headers['accept-encoding'] ?? '')
  const encoding = extname(file) === '.woff2' ? undefined : ['br', 'gzip'].find((name) => accepted.includes(name))
  const body = bodyOf(file, encoding)
  response.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
  for (const [key, value] of headersOf(path)) response.setHeader(key, value)
  response.setHeader('Content-Type', type)
  response.setHeader('Vary', 'Accept-Encoding')
  if (encoding) response.setHeader('Content-Encoding', encoding)
  response.setHeader('Content-Length', body.length)
  response.writeHead(found ? 200 : 404)
  response.end(request.method === 'HEAD' ? undefined : body)
})

server.listen(Number(values.port), '127.0.0.1', () => console.log(`http://127.0.0.1:${values.port}`))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)).closeAllConnections())
