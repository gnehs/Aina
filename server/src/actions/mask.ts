import { text } from '../core/text'

/** Shorter than this, a value turns up in text by chance. */
const shortest = 6
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The part of a value's base64 that is the same wherever in a longer text the value stands. */
const base64Middles = (value: string): string[] => {
  const bytes = Buffer.from(value)
  return [0, 1, 2].flatMap((before) => {
    const written = Buffer.concat([Buffer.alloc(before), bytes]).toString('base64')
    const after = (before + bytes.length) % 3
    const middle = written.slice(before === 0 ? 0 : before + 1, after === 0 ? undefined : after === 1 ? -3 : -2)
    return [middle, middle.replaceAll('+', '-').replaceAll('/', '_')]
  })
}

/**
 * As JSON is written by the libraries of other languages too: some escape `/`, and some write a few
 * characters as `\u0026` (Go `<>&`, .NET `'` and `+` as well).
 */
const jsonForms = (value: string): string[] => {
  const written = JSON.stringify(value).slice(1, -1)
  const asCode = (c: string) => `\\u00${c.charCodeAt(0).toString(16).padStart(2, '0')}`
  return [written, written.replaceAll('/', '\\/')].flatMap((w) => [
    w,
    w.replace(/[<>&]/g, asCode),
    w.replace(/[<>&'+]/g, asCode),
  ])
}

/** A Basic login is base64 already, and a service that echoes it may well show what it read. */
const inside = (prefix: string, value: string): string[] => {
  if (!/^basic\s*$/i.test(prefix)) return []
  const login = Buffer.from(value, 'base64').toString('utf8')
  return [login, login.slice(login.indexOf(':') + 1)]
}

/**
 * Takes a secret out of what another service answered, in the ways a service writes back what it was
 * sent. A service set on giving it away can always write it in another way: this is for accidents.
 */
export function createMask(prefix: string, value: string) {
  // Pasted with its scheme, as in `Bearer …`: a service may write back the token alone.
  const parts = value.split(/\s+/).filter((p) => p !== value && p.length >= 16)
  const forms = [value, ...parts, ...inside(prefix, value)].flatMap((v) => [
    v,
    encodeURIComponent(v),
    // As a form writes it, which also encodes what encodeURIComponent leaves.
    new URLSearchParams([['', v]]).toString().slice(1),
    ...jsonForms(v),
    v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    Buffer.from(v).toString('hex'),
    ...base64Middles(v),
  ])
  const long = [...new Set(forms)].filter((f) => f.length >= shortest).sort((a, b) => b.length - a.length)
  const found = new RegExp(long.map(escaped).join('|'), 'gi')
  /** How much of the end of a cut text may be the start of the secret. */
  const tail = (long[0]?.length ?? 1) - 1

  /** Marks in `cover` every character of `said` that is part of the secret, wherever one of its forms starts. */
  function mark(said: string, cover: Uint8Array): void {
    if (!long.length) return
    const next = new RegExp(found.source, 'gi')
    for (let m = next.exec(said); m; m = next.exec(said)) {
      cover.fill(1, m.index, m.index + m[0].length)
      next.lastIndex = m.index + 1
    }
  }

  return {
    hide: (s: string) => (long.length ? s.replace(found, text.secrets.hidden) : s),
    tail,
    /** As `hide`, with a star for each character, so that a length that was said stays true. */
    starred(said: string): string {
      const cover = new Uint8Array(said.length)
      mark(said, cover)
      return starred(said, cover, said.length)
    },
    /**
     * The same for bytes as they arrive: as many come out as went in. The end of what has arrived is held
     * back until more does, so a secret cut in two by the network is still found.
     */
    stream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
      const reader = body.getReader()
      /** As it arrived, one character for each byte, and which of them are already known to be the secret. */
      let held = ''
      let known = new Uint8Array(0)
      const give = (c: ReadableStreamDefaultController<Uint8Array>, said: string, cover: Uint8Array, upTo: number) =>
        c.enqueue(Buffer.from(starred(said, cover, upTo), 'latin1'))
      return new ReadableStream<Uint8Array>({
        async pull(c) {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) {
              if (held) give(c, held, known, held.length)
              return c.close()
            }
            const said = held + Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('latin1')
            const cover = new Uint8Array(said.length)
            cover.set(known)
            mark(said, cover)
            const upTo = Math.max(0, said.length - tail)
            held = said.slice(upTo)
            known = cover.slice(upTo)
            if (upTo) return give(c, said, cover, upTo)
          }
        },
        cancel: (why) => reader.cancel(why),
      })
    },
  }
}
export type Mask = ReturnType<typeof createMask>

/** The first `upTo` characters of `said`, with a star for each that `cover` marks. */
function starred(said: string, cover: Uint8Array, upTo: number): string {
  let out = ''
  for (let from = 0; from < upTo; ) {
    let end = from + 1
    while (end < upTo && cover[end] === cover[from]) end++
    out += cover[from] ? '*'.repeat(end - from) : said.slice(from, end)
    from = end
  }
  return out
}
