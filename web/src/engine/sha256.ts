/**
 * Synchronous SHA-256 (FIPS 180-4) for fingerprints, payload digests and audit seals.
 * The Web Crypto digest is asynchronous and unavailable on file: pages, so the engine carries its own.
 */
const K = new Uint32Array(64)
const INITIAL = new Uint32Array(8)

function fractionalBits(value: number): number {
  return ((value - Math.floor(value)) * 0x100000000) >>> 0
}

function fillConstants(): void {
  let found = 0
  for (let candidate = 2; found < 64; candidate += 1) {
    let prime = true
    for (let factor = 2; factor * factor <= candidate; factor += 1) if (candidate % factor === 0) prime = false
    if (!prime) continue
    if (found < 8) INITIAL[found] = fractionalBits(Math.sqrt(candidate))
    K[found] = fractionalBits(Math.cbrt(candidate))
    found += 1
  }
}
fillConstants()

const rotate = (x: number, n: number): number => (x >>> n) | (x << (32 - n))
const at = (words: Uint32Array, index: number): number => words[index] as number

function pad(message: Uint8Array): DataView {
  const length = ((message.length + 8) >> 6) * 64 + 64
  const padded = new Uint8Array(length)
  padded.set(message)
  padded[message.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(length - 8, Math.floor(message.length / 0x20000000))
  view.setUint32(length - 4, (message.length << 3) >>> 0)
  return view
}

function compress(hash: Uint32Array, view: DataView, offset: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4)
  for (let i = 16; i < 64; i += 1) {
    const x = at(w, i - 15)
    const y = at(w, i - 2)
    const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)
    const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10)
    w[i] = at(w, i - 16) + s0 + at(w, i - 7) + s1
  }
  let [a, b, c, d, e, f, g, h] = hash as unknown as [number, number, number, number, number, number, number, number]
  for (let i = 0; i < 64; i += 1) {
    const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)
    const t1 = (h + s1 + ((e & f) ^ (~e & g)) + at(K, i) + at(w, i)) | 0
    const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
    h = g
    g = f
    f = e
    e = (d + t1) | 0
    d = c
    c = b
    b = a
    a = (t1 + t2) | 0
  }
  ;[a, b, c, d, e, f, g, h].forEach((value, index) => {
    hash[index] = at(hash, index) + value
  })
}

export function sha256(text: string): string {
  const view = pad(new TextEncoder().encode(text))
  const hash = INITIAL.slice()
  const schedule = new Uint32Array(64)
  for (let offset = 0; offset < view.byteLength; offset += 64) compress(hash, view, offset, schedule)
  return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('')
}
