/**
 * HMAC-SHA256 that answers at once. The browser's own is a promise, and `fileUrl()` goes straight into
 * an <img src>.
 */
const K = new Uint32Array(64)
const start = new Uint32Array(8)
/** The first 32 bits of the fractional parts of the roots of the first primes, as the standard has them. */
for (let n = 2, found = 0; found < 64; n++) {
  let prime = true
  for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false
  if (!prime) continue
  const fraction = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0
  if (found < 8) start[found] = fraction(n ** (1 / 2))
  K[found++] = fraction(n ** (1 / 3))
}

const at = (words: Uint32Array, i: number) => words[i] ?? 0
const turn = (x: number, by: number) => (x >>> by) | (x << (32 - by))

function sha256(data: Uint8Array): Uint8Array {
  const length = (data.length + 9 + 63) & ~63
  const padded = new Uint8Array(length)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(length - 4, data.length * 8)
  const h = start.slice()
  const w = new Uint32Array(64)
  for (let block = 0; block < length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = at(w, i - 15)
      const b = at(w, i - 2)
      const s0 = turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)
      const s1 = turn(b, 17) ^ turn(b, 19) ^ (b >>> 10)
      w[i] = at(w, i - 16) + s0 + at(w, i - 7) + s1
    }
    const v = h.slice()
    for (let i = 0; i < 64; i++) {
      const [a, b, c, d, e, f, g, last] = [...v] as [number, number, number, number, number, number, number, number]
      const t1 = last + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + at(K, i) + at(w, i)
      const t2 = (turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))
      v.set([t1 + t2, a, b, c, d + t1, e, f, g])
    }
    for (let i = 0; i < 8; i++) h[i] = at(h, i) + at(v, i)
  }
  const out = new Uint8Array(32)
  h.forEach((word, i) => {
    new DataView(out.buffer).setUint32(i * 4, word)
  })
  return out
}

const joined = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

/** base64url, for a key and a message of plain text. The key is at most 64 bytes. */
export function hmac(key: string, message: string): string {
  const bytes = new TextEncoder()
  const block = joined(bytes.encode(key), new Uint8Array(64)).subarray(0, 64)
  const inner = sha256(
    joined(
      block.map((b) => b ^ 0x36),
      bytes.encode(message),
    ),
  )
  const mac = sha256(
    joined(
      block.map((b) => b ^ 0x5c),
      inner,
    ),
  )
  return btoa(String.fromCharCode(...mac))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}
