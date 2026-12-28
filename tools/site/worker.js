/*
 * Keeps the whole application after the first visit, so that the next one works without a network.
 * The build fills in the version and the list of files. Nothing else is ever stored, and no request leaves the origin.
 */
const VERSION = '__VERSION__'
const FILES = __FILES__
const CACHE = `nexus400-${VERSION}`

self.addEventListener('install', (event) => {
  // 'reload' asks the server, not the cache of the browser, which could hold a page of an older version.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: file === './' ? 'reload' : 'default' })))))
})

// A new version waits until the last tab of the old one is closed. Until then the old tabs find their own files here.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith('nexus400-') && name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  const root = new URL('./', self.location.href)
  const kept = () => caches.open(CACHE).then((cache) => cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: request.mode === 'navigate' }))
  if (request.mode === 'navigate') {
    // Only the page itself is kept. Any other address is answered by the server, also when it does not exist.
    if (url.pathname === root.pathname || url.pathname === `${root.pathname}index.html`) event.respondWith(fetch(request).catch(async (failure) => (await kept()) ?? Promise.reject(failure)))
    return
  }
  // The names of these files contain their hash, so a kept one is never out of date.
  event.respondWith(kept().then((response) => response ?? fetch(request)))
})
