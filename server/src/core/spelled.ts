/**
 * Finds given texts in bytes that arrive piece by piece, however each of their characters is written:
 * as itself, `%2F`, `\u002F`, `\/` or `&#47;`, each on its own; and the whole as hexadecimal or as base64,
 * with what is put between the bytes or at the end of a line.
 *
 * Each scan keeps, for every way the bytes so far can be read, how far into a text that way has come. The
 * work for a byte does not grow with the length of the texts, and nothing is read twice when more arrives.
 */

const code = (c: string) => c.charCodeAt(0)
const percent = code('%')
const ampersand = code('&')
const backslash = code('\\')
const plus = code('+')
/** How often one escape may be escaped again, as `%252F` and `&amp;#47;` are. */
const again = 3
const mostSlashes = 2 ** again
/** What may stand between two bytes: a line's end, and the indent of the next. */
const mostBetween = 40
/** UTF-16 and UTF-32 put up to three between the letters of ASCII. More are not text. */
const mostNuls = 3

const names: Readonly<Record<string, string>> = {
  ...{ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", sol: '/', bsol: '\\', plus: '+', equals: '=' },
  ...{ percnt: '%', num: '#', colon: ':', semi: ';', comma: ',', period: '.', lowbar: '_', commat: '@' },
  ...{ excl: '!', dollar: '$', ast: '*', quest: '?', lpar: '(', rpar: ')', lsqb: '[', rsqb: ']', lbrack: '[' },
  ...{ rbrack: ']', lcub: '{', rcub: '}', lbrace: '{', rbrace: '}', verbar: '|', vert: '|', grave: '`', Hat: '^' },
}
const nameList = Object.keys(names)
const controls: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', 0: '\0' }

const lower = (b: number) => (b >= 65 && b <= 90 ? b + 32 : b)
/** base64 has a second alphabet, for addresses. */
const oneAlphabet = (b: number) => (b === code('-') ? plus : b === code('_') ? code('/') : lower(b))
const isPunctuation = (b: number) => b > 32 && b < 127 && !/[a-z0-9]/i.test(String.fromCharCode(b))
const utf8 = (point: number): readonly number[] =>
  point > 0x10ffff || (point >= 0xd800 && point < 0xe000) ? [] : [...Buffer.from(String.fromCodePoint(point))]
const hexDigit = (b: number) => {
  if (b >= 48 && b <= 57) return b - 48
  const letter = lower(b)
  return letter >= 97 && letter <= 102 ? letter - 87 : -1
}

/** The texts as one tree of bytes, with where to go on when the next one does not fit. 0 is its root. */
type Tree = {
  readonly byte: readonly number[]
  readonly child: readonly number[]
  readonly sibling: readonly number[]
  /** The longest other beginning that ends here, that has a byte this one has not. */
  readonly fail: readonly number[]
  readonly depth: readonly number[]
  /** The length of the longest text that is complete here. */
  readonly whole: readonly number[]
  /** The length of the longest beginning of a text that more bytes can still complete. */
  readonly begun: readonly number[]
}

function childOf(tree: Pick<Tree, 'byte' | 'child' | 'sibling'>, at: number, byte: number): number {
  let c = tree.child[at] ?? 0
  while (c && tree.byte[c] !== byte) c = tree.sibling[c] ?? 0
  return c
}

function treeOf(texts: readonly Uint8Array[], fold: (b: number) => number): Tree {
  const t = { byte: [0], child: [0], sibling: [0], fail: [0], depth: [0], whole: [0], begun: [0] }
  for (const text of texts) {
    let at = 0
    for (const b of text) {
      const byte = fold(b)
      let next = childOf(t, at, byte)
      if (!next) {
        next = t.byte.length
        t.byte.push(byte)
        t.sibling.push(t.child[at] ?? 0)
        t.child.push(0)
        t.fail.push(0)
        t.whole.push(0)
        t.begun.push(0)
        t.depth.push((t.depth[at] ?? 0) + 1)
        t.child[at] = next
      }
      at = next
    }
    t.whole[at] = t.depth[at] ?? 0
  }
  /** The longest other beginning that ends here. */
  const suffix = [0]
  const order = [0]
  for (let i = 0; i < order.length; i++) {
    const at = order[i] ?? 0
    for (let c = t.child[at] ?? 0; c; c = t.sibling[c] ?? 0) {
      order.push(c)
      let from = at
      let found = 0
      while (from && !found) {
        from = suffix[from] ?? 0
        found = childOf(t, from, t.byte[c] ?? 0)
      }
      suffix[c] = found
      t.whole[c] ||= t.whole[found] ?? 0
    }
    const next = suffix[at] ?? 0
    const child = t.child[at] ?? 0
    const same = child && !t.sibling[child] && childOf(t, next, t.byte[child] ?? 0) && !t.sibling[t.child[next] ?? 0]
    t.fail[at] = same ? (t.fail[next] ?? 0) : next
    t.begun[at] = child ? (t.depth[at] ?? 0) : (t.begun[next] ?? 0)
  }
  return t
}

type Numbers = Uint8Array | Float64Array
/** A row of numbers that grows at its end and is given up from its start, each counted from the first of all. */
class Row<T extends Numbers> {
  /** `items[0]` is number `first`. What was given up stays until there is more of it than of the rest. */
  first = 0
  end = 0
  private from = 0
  constructor(
    public items: T,
    private readonly create: (size: number) => T,
  ) {}
  /** Room for `more` at the end. */
  reserve(more: number): void {
    const kept = this.end - this.from
    if (this.end - this.first + more <= this.items.length) return
    const items = kept + more > this.items.length / 2 ? this.create(2 * (kept + more)) : this.items
    const rest = this.items.subarray(this.from - this.first, this.end - this.first)
    if (items === this.items) items.copyWithin(0, this.from - this.first, this.end - this.first)
    else items.set(rest)
    this.items = items
    this.first = this.from
  }
  slice(from: number, to: number): T {
    return this.items.slice(from - this.first, to - this.first) as T
  }
  giveUp(to: number): void {
    this.from = to
  }
}
const bytesRow = () => new Row<Uint8Array>(new Uint8Array(0), (n) => new Uint8Array(n))

/** What has arrived, as a scan reads it. */
class Arrived {
  readonly bytes = bytesRow()
  done = false
  /** Set when a reading went past the end, and what is still to come decides it. */
  short = false
  /** -1 past the end. */
  peek(at: number): number {
    const { items, first, end } = this.bytes
    if (at < end) return items[at - first] ?? -1
    this.short ||= !this.done
    return -1
  }
  /** The number written with exactly `digits` hexadecimal digits, or -1. */
  hex(at: number, digits: number): number {
    let value = 0
    for (let i = 0; i < digits; i++) {
      const digit = hexDigit(this.peek(at + i))
      if (digit < 0) return -1
      value = value * 16 + digit
    }
    return value
  }
}

/** One way to read what stands somewhere: the bytes it means, and where the next begins. */
type Reading = { readonly means: readonly number[]; readonly end: number; readonly between: boolean }
const reading = (means: readonly number[], end: number, between = false): Reading => ({ means, end, between })

/** `%2F` and `&#47;`, and either of them escaped again. */
function escapedOnce(a: Arrived, at: number, out: Reading[]): void {
  const first = a.peek(at)
  let next = at + 1
  if (first === percent) {
    for (let level = 0; level <= again; level++) {
      const byte = a.hex(next, 2)
      if (byte < 0) return
      next += 2
      out.push(reading([byte], next))
      if (byte !== percent) return
    }
  }
  if (first !== ampersand) return
  for (let level = 0; level <= again; level++) {
    if (a.peek(next) === code('#')) {
      numbered(a, next + 1, out)
      return
    }
    let name = ''
    while (nameList.some((n) => n.startsWith(name)) && a.peek(next) !== code(';')) {
      const b = a.peek(next++)
      if (b < 0) return
      name += String.fromCharCode(b)
    }
    const means = Object.hasOwn(names, name) ? names[name] : undefined
    if (!means) return
    next++
    out.push(reading([code(means)], next))
    if (name !== 'amp') return
  }
}

/** `47;` or `x2F;`, after `&#`. */
function numbered(a: Arrived, at: number, out: Reading[]): void {
  const base = lower(a.peek(at)) === code('x') ? 16 : 10
  let next = base === 16 ? at + 1 : at
  let point = 0
  for (let digits = 0; digits <= 8; digits++) {
    const b = a.peek(next++)
    if (b === code(';') && digits) out.push(reading(utf8(point), next))
    const digit = hexDigit(b)
    if (digit < 0 || digit >= base) return
    point = point * base + digit
  }
}

/** What follows backslashes that end before `at`: `u002F`, `x2F`, `/`, or more of them when it was escaped again. */
function afterBackslash(a: Arrived, at: number, out: Reading[]): void {
  let next = at
  for (let slashes = 1; slashes <= mostSlashes; slashes++) {
    const b = a.peek(next)
    const other: Reading[] = b === backslash ? [reading([backslash], next + 1)] : []
    escapedOnce(a, next, other)
    const more = other.find((r) => r.means[0] === backslash)
    if (more) {
      // Two stand for one, and so do four and eight when that was written again.
      if (Number.isInteger(Math.log2(slashes + 1))) out.push(more)
      next = more.end
      continue
    }
    for (const r of other) if (isPunctuation(r.means[0] ?? 0)) out.push(r)
    const letter = b < 0 ? '' : String.fromCharCode(b)
    if (letter === 'u') unicode(a, next + 1, slashes, out)
    else if (letter === 'U') {
      const point = a.hex(next + 1, 8)
      if (point >= 0) out.push(reading(utf8(point), next + 9))
    } else if (letter === 'x') {
      const byte = a.hex(next + 1, 2)
      if (byte >= 0) out.push(reading([byte], next + 3))
    } else if (Object.hasOwn(controls, letter)) out.push(reading([code(controls[letter] ?? '')], next + 1))
    else if (isPunctuation(b)) out.push(reading([b], next + 1))
    return
  }
}

/** `002F` or `{2F}`, after `\u`; and the second half of a character that takes two. */
function unicode(a: Arrived, at: number, slashes: number, out: Reading[]): void {
  if (a.peek(at) === code('{')) {
    let point = 0
    for (let next = at + 1; next <= at + 9; next++) {
      const b = a.peek(next)
      if (b === code('}')) out.push(reading(utf8(point), next + 1))
      const digit = hexDigit(b)
      if (digit < 0) return
      point = point * 16 + digit
    }
    return
  }
  const point = a.hex(at, 4)
  if (point < 0) return
  if (point < 0xd800 || point >= 0xdc00) {
    out.push(reading(utf8(point), at + 4))
    return
  }
  let next = at + 4
  for (let i = 0; i < slashes; i++) if (a.peek(next++) !== backslash) return
  if (a.peek(next++) !== code('u')) return
  const low = a.hex(next, 4)
  if (low >= 0xdc00 && low < 0xe000) {
    out.push(reading(utf8(0x10000 + (point - 0xd800) * 1024 + (low - 0xdc00)), next + 4))
  }
}

function escaped(a: Arrived, at: number, out: Reading[]): void {
  const first = a.peek(at)
  if (first === backslash) afterBackslash(a, at + 1, out)
  if (first !== percent && first !== ampersand) return
  escapedOnce(a, at, out)
  // `%5C%2F`: what was escaped may be an escape itself.
  for (const r of [...out]) if (r.means[0] === backslash) afterBackslash(a, r.end, out)
}

const lineEnd = (b: number) => b === 10 || b === 13
const blank = (b: number) => b === 32 || b === 9
const introduces = (b: number) => b === percent || b === ampersand || b === backslash

/** Whether a text's second byte can be `b`. */
function second(tree: Tree, b: number): boolean {
  for (let c = tree.child[0] ?? 0; c; c = tree.sibling[c] ?? 0) if (childOf(tree, c, b)) return true
  return false
}

/** How a scan reads bytes. */
type Way = {
  readonly fold: (b: number) => number
  /** Whether `%2F` and the like stand for one byte. */
  readonly escapes: boolean
  /** Whether a text may begin with this byte, as it is. */
  begins(tree: Tree, b: number): boolean
  /** Whether this byte may come after one that a text began with as it is. */
  follows(tree: Tree, b: number): boolean
  /** Adds every way to read what stands at `at`. */
  read(a: Arrived, at: number, out: Reading[]): void
  /** What may come between two bytes before any line has ended. */
  between(b: number): boolean
}

const asText: Way = {
  fold: lower,
  escapes: true,
  begins: (tree, b) => childOf(tree, 0, lower(b)) > 0,
  follows: (tree, b) => b === plus || second(tree, lower(b)),
  read(a, at, out) {
    escaped(a, at, out)
    const b = a.peek(at)
    // As a form writes a space.
    if (b === plus) out.push(reading([32], at + 1))
    out.push(reading([b], at + 1))
  },
  between: () => false,
}

const asBase64: Way = {
  fold: oneAlphabet,
  escapes: true,
  begins: (tree, b) => childOf(tree, 0, oneAlphabet(b)) > 0,
  follows: (tree, b) => lineEnd(b) || second(tree, oneAlphabet(b)),
  read(a, at, out) {
    escaped(a, at, out)
    out.push(reading([a.peek(at)], at + 1))
    for (const [i, { means, end }] of out.entries()) {
      const [b = 0] = means
      if (lineEnd(b) || blank(b)) out[i] = reading(means, end, true)
    }
  },
  between: lineEnd,
}

const separators = new Set([...' \t\r\n:-,'].map(code))
const asHex: Way = {
  fold: lower,
  escapes: false,
  begins(tree, b) {
    const digit = hexDigit(b)
    if (digit < 0) return false
    for (let c = tree.child[0] ?? 0; c; c = tree.sibling[c] ?? 0) {
      const byte = tree.byte[c] ?? 0
      if (byte >> 4 === digit || (byte >= 97 && byte <= 122 && (byte - 32) >> 4 === digit)) return true
    }
    return false
  },
  follows: (_tree, b) => hexDigit(b) >= 0,
  read(a, at, out) {
    const b = a.peek(at)
    if (separators.has(b)) {
      out.push(reading([b], at + 1, true))
      return
    }
    const byte = a.hex(at, 2)
    if (byte >= 0) out.push(reading([byte], at + 2))
  },
  between: () => true,
}

/** One way the bytes so far can be read: how far it has come, and where each byte of that began. */
type Thread = {
  readonly state: number
  readonly began: number[]
  /** How much has come between the last byte and the next, and whether a line ended in it. */
  readonly gap: number
  readonly newLine: boolean
}
type Span = { from: number; to: number }

function createScan(tree: Tree, way: Way) {
  const table = (is: (b: number) => boolean) => Uint8Array.from({ length: 256 }, (_, b) => (is(b) ? 1 : 0))
  const escapes = table((b) => way.escapes && introduces(b))
  const begins = table((b) => escapes[b] === 1 || way.begins(tree, b))
  const follows = table((b) => escapes[b] === 1 || way.follows(tree, b))
  let at = 0
  /** By where each goes on. */
  const ahead = new Map<number, Thread[]>()
  const readings: Reading[] = []
  const fresh: readonly Thread[] = [{ state: 0, began: [], gap: 0, newLine: false }]
  const startOf = (t: Thread, length: number) => t.began[t.began.length - length] ?? 0

  function put(end: number, t: Thread): void {
    const there = ahead.get(end)
    if (!there) {
      ahead.set(end, [t])
      return
    }
    const same = there.findIndex((o) => o.state === t.state && o.gap === t.gap && o.newLine === t.newLine)
    const other = there[same]
    const depth = tree.depth[t.state] ?? 0
    if (!other) there.push(t)
    else if (startOf(t, depth) < startOf(other, depth)) there[same] = t
  }

  function after(state: number, means: number): number {
    const byte = way.fold(means)
    for (let from = state; ; from = tree.fail[from] ?? 0) {
      const next = childOf(tree, from, byte)
      if (next || !from) return next
    }
  }

  /** Whether anything of a text is left when `t` goes on with `r`. */
  function goesOn(t: Thread, r: Reading): boolean {
    if (r.between) {
      const [b = 0] = r.means
      // A second line's end is the end of what was written, so a message is never held for the next one.
      return t.state > 0 && t.gap < mostBetween && (t.newLine ? blank(b) : way.between(b))
    }
    let state = t.state
    for (const means of r.means) state = after(state, means)
    return state > 0
  }

  /** `began` is the thread's own, or a copy when it goes on in more than one way. */
  function advance(t: Thread, r: Reading, began: number[], found: Span[]): void {
    if (r.between) {
      put(r.end, { state: t.state, began, gap: t.gap + 1, newLine: t.newLine || r.means[0] === 10 })
      return
    }
    let state = t.state
    for (const means of r.means) {
      state = after(state, means)
      began.push(at)
      const whole = tree.whole[state] ?? 0
      if (!whole) continue
      const span = { from: began[began.length - whole] ?? 0, to: r.end }
      const last = found.at(-1)
      if (last && span.from <= last.to && span.to >= last.from) {
        last.from = Math.min(last.from, span.from)
        last.to = Math.max(last.to, span.to)
      } else found.push(span)
    }
    const depth = tree.depth[state] ?? 0
    if (began.length > 2 * depth + 64) began.splice(0, began.length - depth)
    put(r.end, { state, began, gap: 0, newLine: false })
  }

  /** The next place where anything is to be read, or `end`. Most of what a service says is passed over here. */
  function next(from: number, { items, first, end }: Row<Uint8Array>): number {
    if (ahead.size) return from
    const to = end - first
    for (let i = from - first; i < to; i++) {
      const b = items[i] as number
      if (begins[b] === 0) continue
      const after = items[i + 1] as number
      // An escape goes on in letters, digits or signs. For the last byte there is no telling yet.
      if (i + 1 === to || (escapes[b] === 1 && after > 32 && after < 127) || follows[after] === 1) return i + first
    }
    return end
  }

  return {
    /** Reads on, and says where texts were found. */
    run(a: Arrived): Span[] {
      const found: Span[] = []
      const { bytes } = a
      for (at = next(at, bytes); at < bytes.end; at = next(at + 1, bytes)) {
        const threads = ahead.get(at)
        if (!threads && begins[bytes.items[at - bytes.first] as number] === 0) continue
        readings.length = 0
        a.short = false
        way.read(a, at, readings)
        if (a.short) break
        ahead.delete(at)
        for (const t of threads ?? fresh) {
          const on = readings.filter((r) => goesOn(t, r))
          const depth = tree.depth[t.state] ?? 0
          on.forEach((r, i) => {
            const own = threads && i === on.length - 1
            advance(t, r, own ? t.began : t.began.slice(t.began.length - depth), found)
          })
        }
      }
      return found
    },
    /** From where on what has arrived may be the beginning of a text. */
    open(): number {
      let from = at
      for (const threads of ahead.values()) {
        for (const t of threads) {
          const begun = tree.begun[t.state] ?? 0
          if (begun) from = Math.min(from, startOf(t, begun))
        }
      }
      return from
    },
  }
}

export type Given = {
  readonly bytes: Uint8Array
  /** 1 for each of them that is part of a text. */
  readonly found: Uint8Array
}

/**
 * `texts` are looked for as they are and as hexadecimal; `base64` are pieces of base64 already. Letters
 * match in either case.
 */
export function createFinder(texts: readonly Uint8Array[], base64: readonly Uint8Array[]) {
  const plainTree = treeOf(texts, lower)
  const base64Tree = treeOf(base64, oneAlphabet)

  /** For one body: takes what arrived, and gives out all that cannot be part of a text still to be completed. */
  return () => {
    const scans = [createScan(plainTree, asText), createScan(plainTree, asHex), createScan(base64Tree, asBase64)]
    const a = new Arrived()
    const raw = bytesRow()
    const found = bytesRow()
    /** Where in `raw` each of `a.bytes` is: those leave out the NULs that come between letters. */
    const where = new Row<Float64Array>(new Float64Array(0), (n) => new Float64Array(n))
    let nuls = 0
    /** Up to where it was given out. */
    let out = 0

    function take(piece: Uint8Array): void {
      for (const row of [raw, found, a.bytes, where]) row.reserve(piece.length)
      raw.items.set(piece, raw.end - raw.first)
      found.items.fill(0, found.end - found.first, found.end - found.first + piece.length)
      const bytes = a.bytes.items
      const places = where.items
      const start = a.bytes.end - a.bytes.first
      let size = start
      let run = nuls
      for (let i = 0; i < piece.length; i++) {
        const b = piece[i] as number
        run = b === 0 ? run + 1 : 0
        if (b === 0 && run <= mostNuls) continue
        bytes[size] = b
        places[size++] = raw.end + i
      }
      nuls = run
      raw.end += piece.length
      found.end = raw.end
      a.bytes.end += size - start
      where.end = a.bytes.end
    }

    return (piece: Uint8Array, done: boolean): Given => {
      take(piece)
      a.done = done
      const placeOf = (at: number) => where.items[at - where.first] ?? 0
      for (const scan of scans) {
        for (const { from, to } of scan.run(a)) {
          for (let i = from; i < to; i++) found.items[placeOf(i) - found.first] = 1
        }
      }
      const { end } = a.bytes
      const open = done ? end : Math.min(...scans.map((s) => s.open()))
      const cut = open === end ? raw.end : placeOf(open)
      const given = { bytes: raw.slice(out, cut), found: found.slice(out, cut) }
      out = cut
      for (const row of [raw, found]) row.giveUp(cut)
      for (const row of [a.bytes, where]) row.giveUp(open)
      return given
    }
  }
}
