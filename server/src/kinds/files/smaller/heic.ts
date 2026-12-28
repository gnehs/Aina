/**
 * What libheif does not hand over of a HEIC: the colour profile its pixels are in. The file is anyone's, so
 * every box is read inside the one that holds it and no length is taken on trust.
 */
type Box = { readonly type: string; readonly from: number; readonly to: number }

/** The boxes lying between `from` and `to`. One that claims to reach further ends the list. */
function boxes(b: Buffer, from: number, to: number): Box[] {
  const found: Box[] = []
  for (let at = from; at + 8 <= to && found.length < 4096; ) {
    let length = b.readUInt32BE(at)
    let head = 8
    if (length === 1 && at + 16 <= to) {
      length = Number(b.readBigUInt64BE(at + 8))
      head = 16
    } else if (length === 0) length = to - at
    if (length < head || at + length > to) break
    found.push({ type: b.toString('latin1', at + 4, at + 8), from: at + head, to: at + length })
    at += length
  }
  return found
}

const child = (b: Buffer, of: Box | undefined, type: string, skip = 0): Box | undefined =>
  of && boxes(b, of.from + skip, of.to).find((x) => x.type === type)

/** An item's number, two or four bytes wide. */
const id = (b: Buffer, at: number, wide: boolean) => (wide ? b.readUInt32BE(at) : b.readUInt16BE(at))

/** The properties of each item, as places in the list of properties (`ipma`). */
function associations(b: Buffer, ipma: Box): Map<number, number[]> {
  const all = new Map<number, number[]>()
  const version = b.readUInt8(ipma.from)
  const long = (b.readUInt8(ipma.from + 3) & 1) === 1
  let at = ipma.from + 8
  for (let n = b.readUInt32BE(ipma.from + 4); n > 0 && at < ipma.to; n--) {
    const item = id(b, at, version > 0)
    at += version > 0 ? 4 : 2
    const count = b.readUInt8(at++)
    const own: number[] = []
    for (let i = 0; i < count; i++, at += long ? 2 : 1) {
      own.push(long ? b.readUInt16BE(at) & 0x7fff : b.readUInt8(at) & 0x7f)
    }
    all.set(item, own)
  }
  return all
}

/** The first of the pieces a picture in tiles is put together from. */
function firstTile(b: Buffer, iref: Box | undefined, primary: number): number | null {
  if (!iref) return null
  const wide = b.readUInt8(iref.from) > 0
  const step = wide ? 4 : 2
  for (const ref of boxes(b, iref.from + 4, iref.to)) {
    if (ref.type !== 'dimg' || id(b, ref.from, wide) !== primary) continue
    return b.readUInt16BE(ref.from + step) > 0 ? id(b, ref.from + step + 2, wide) : null
  }
  return null
}

function profileOf(b: Buffer): Buffer | null {
  const meta = boxes(b, 0, b.length).find((x) => x.type === 'meta')
  // `meta` is a box with a version of its own before its boxes.
  const inside = (type: string) => child(b, meta, type, 4)
  const pitm = inside('pitm')
  const iprp = inside('iprp')
  const properties = child(b, iprp, 'ipco')
  const ipma = child(b, iprp, 'ipma')
  if (!pitm || !properties || !ipma) return null
  const primary = id(b, pitm.from + 4, b.readUInt8(pitm.from) > 0)
  const list = boxes(b, properties.from, properties.to)
  const of = associations(b, ipma)
  // A grid of tiles may leave the colour to its tiles.
  for (const item of [primary, firstTile(b, inside('iref'), primary)]) {
    for (const place of item === null ? [] : (of.get(item) ?? [])) {
      const property = list[place - 1]
      if (property?.type !== 'colr') continue
      const kind = b.toString('latin1', property.from, property.from + 4)
      if (kind === 'prof' || kind === 'rICC') return b.subarray(property.from + 4, property.to)
    }
  }
  return null
}

/** The ICC profile of the file's main picture, or null when it has none or says it in another way. */
export function heicProfile(file: Buffer): Buffer | null {
  try {
    const profile = profileOf(file)
    return profile && profile.length >= 128 && profile.length <= 1024 * 1024 ? profile : null
  } catch {
    // A field that lies outside the file.
    return null
  }
}
