import { createFinder } from '../core/spelled'
import { text } from '../core/text'

/** Shorter than this, a value turns up in text by chance. */
const shortest = 6
const star = 42

/** The part of a value's base64 that is the same wherever in a longer text the value stands. */
const base64Middles = (value: Uint8Array): Buffer[] =>
  [0, 1, 2].map((before) => {
    const written = Buffer.concat([Buffer.alloc(before), value]).toString('base64')
    const after = (before + value.length) % 3
    return Buffer.from(written.slice(before === 0 ? 0 : before + 1, after === 0 ? undefined : after === 1 ? -3 : -2))
  })

/**
 * A Basic login is base64 already, and a service that echoes it may well show what it read, as UTF-8 or
 * with a letter for each byte. The scheme is in the prefix, or was pasted along with the login.
 */
function logins(prefix: string, value: string): Buffer[] {
  const written = `${prefix} ${value}`.match(/^\s*basic\s+(\S+)/i)?.[1]
  if (!written) return []
  const login = Buffer.from(written, 'base64')
  return [login, Buffer.from(login.toString('latin1'))].flatMap((l) => [l, l.subarray(l.indexOf(':') + 1)])
}

/**
 * Takes secrets out of what another service answered, in the ways a service writes back what it was
 * sent (core/spelled.ts). A service set on giving it away can always write it in another way: this is for
 * accidents.
 */
export function createMask(prefix: string, ...values: readonly string[]) {
  const forms = values.flatMap((value) => {
    // Pasted with its scheme, as in `Bearer …`: a service may write back the token alone.
    const parts = value.split(/\s+/).filter((p) => p !== value && p.length >= 16)
    return [...[value, ...parts].map((v) => Buffer.from(v)), ...logins(prefix, value)]
  })
  const long = (list: Buffer[]) => list.filter((f) => f.length >= shortest)
  const begin = createFinder(long(forms), long(forms.flatMap(base64Middles)))

  /** With a star for each byte of it, so that a length that was said stays true. */
  function starred(find: ReturnType<typeof begin>, said: Uint8Array, done: boolean): Uint8Array {
    const { bytes, found } = find(said, done)
    const out = new Uint8Array(bytes)
    // What stands between letters as UTF-16 writes them stays, or the stars would be read as other letters.
    for (let i = found.indexOf(1); i >= 0; i = found.indexOf(1, i + 1)) if (out[i]) out[i] = star
    return out
  }

  return {
    /** `cut`: there was more, so an end that may be the beginning of the secret is left out. */
    hide(said: string, cut = false): string {
      const { bytes, found } = begin()(Buffer.from(said), !cut)
      const out: string[] = []
      const read = Buffer.from(bytes)
      for (let from = 0; from < read.length; ) {
        const hidden = found[from] === 1
        const next = found.indexOf(hidden ? 0 : 1, from)
        const to = next < 0 ? read.length : next
        out.push(hidden ? text.secrets.hidden : read.toString('utf8', from, to))
        from = to
      }
      return out.join('')
    },
    /** For a header as it is on the wire, one character for each byte. */
    starred: (said: string): string =>
      Buffer.from(starred(begin(), Buffer.from(said, 'latin1'), true)).toString('latin1'),
    /**
     * The same for bytes as they arrive: as many come out as went in. Only an end that may be the beginning
     * of the secret is held back until more arrives, so a secret cut in two by the network is still found.
     */
    stream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
      const reader = body.getReader()
      const find = begin()
      return new ReadableStream<Uint8Array>({
        async pull(c) {
          for (;;) {
            const { value: piece, done } = await reader.read()
            const out = starred(find, piece ?? new Uint8Array(0), done)
            if (out.length) c.enqueue(out)
            if (done) return c.close()
            if (out.length) return
          }
        },
        cancel: (why) => reader.cancel(why),
      })
    },
  }
}
export type Mask = ReturnType<typeof createMask>
