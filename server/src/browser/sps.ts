/**
 * What NVIDIA's encoder leaves out of the head of its H.264: that pictures are shown in the order they come.
 * Without it a decoder on a graphics card waits for more pictures before it shows the first, and more only come
 * once that one is shown.
 */
const start = Buffer.from([0, 0, 1])

/** The same H.264 with that said in its head. One whose head cannot be read stays as it is. */
export function shownInOrder(h264: Buffer): Buffer {
  for (let at = h264.indexOf(start); at >= 0; at = h264.indexOf(start, at + 3)) {
    const from = at + 3
    const type = (h264[from] ?? 0) & 31
    if (type === 1 || type === 5) return h264
    if (type !== 7) continue
    const next = h264.indexOf(start, from)
    let to = next < 0 ? h264.length : next
    while (h264[to - 1] === 0) to--
    const sps = rewrite(h264.subarray(from, to))
    return sps ? Buffer.concat([h264.subarray(0, from), sps, h264.subarray(to)]) : h264
  }
  return h264
}

/** ITU-T H.264, 7.3.2.1.1 and E.1.1. Everything up to `bitstream_restriction_flag` is kept bit for bit. */
function rewrite(sps: Buffer): Buffer | null {
  const plain: number[] = []
  for (const [i, byte] of sps.entries()) {
    if (!(byte === 3 && i > 1 && sps[i - 1] === 0 && sps[i - 2] === 0)) plain.push(byte)
  }
  const bits = plain.map((b) => b.toString(2).padStart(8, '0')).join('')
  let at = 0
  const u = (n: number) => {
    at += n
    return Number.parseInt(bits.slice(at - n, at), 2)
  }
  const ue = () => {
    let zeros = 0
    while (bits[at + zeros] === '0') zeros++
    at += zeros
    return u(zeros + 1) - 1
  }
  const hrd = () => {
    const ways = ue() + 1
    u(8)
    for (let i = 0; i < ways && at < bits.length; i++) {
      ue()
      ue()
      u(1)
    }
    u(20)
  }

  u(8)
  const profile = u(8)
  u(16)
  ue()
  if ([100, 110, 122, 244].includes(profile)) {
    if (ue() === 3) u(1)
    ue()
    ue()
    u(1)
    // Scaling lists: no encoder here writes them.
    if (u(1)) return null
  }
  ue()
  const order = ue()
  if (order === 0) ue()
  else if (order === 1) return null
  const references = ue()
  u(1)
  ue()
  ue()
  if (!u(1)) u(1)
  u(1)
  if (u(1)) for (let side = 0; side < 4; side++) ue()
  let kept: string
  if (u(1)) {
    if (u(1) && u(8) === 255) u(32)
    if (u(1)) u(1)
    if (u(1)) {
      u(4)
      if (u(1)) u(24)
    }
    if (u(1)) {
      ue()
      ue()
    }
    if (u(1)) u(65)
    const nal = u(1)
    if (nal) hrd()
    const vcl = u(1)
    if (vcl) hrd()
    if (nal || vcl) u(1)
    u(1)
    kept = bits.slice(0, at)
  } else {
    // It says nothing on how to show it: then all of that is left out, one bit for each.
    kept = `${bits.slice(0, at - 1)}1${'0'.repeat(8)}`
  }
  // At least the bit that is replaced and the one that ends it.
  if (at + (kept.length > at ? 0 : 1) >= bits.length) return null

  const code = (n: number) => (n + 1).toString(2).padStart(2 * (n + 1).toString(2).length - 1, '0')
  // Vectors may leave the picture, no limit on sizes, vectors as long as the format allows, nothing out of order.
  const said = `${kept}11${[0, 0, 15, 15, 0, references].map(code).join('')}1`
  const out: number[] = []
  for (let i = 0; i < said.length; i += 8) {
    const byte = Number.parseInt(said.slice(i, i + 8).padEnd(8, '0'), 2)
    if (byte <= 3 && out.at(-1) === 0 && out.at(-2) === 0) out.push(3)
    out.push(byte)
  }
  return Buffer.from(out)
}
