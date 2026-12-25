/**
 * Puts fields of the password manager into the body of a request, where the program wrote what stands for them
 * (docs/decisions/65). The program never has the real ones, so what would let it learn them is not sent: they
 * go in no address, no header and no kind of body whose rules for special characters aina does not know.
 */
import type { HeaderList, StandIns } from '../backend/contract'

/** How each kind of body writes a text inside another. */
const writtenIn: Readonly<Record<string, (value: string) => string>> = {
  'application/json': (v) => JSON.stringify(v).slice(1, -1),
  'application/x-www-form-urlencoded': (v) => new URLSearchParams([['', v]]).toString().slice(1),
  // A part is as it is. No field has a line's end, so none can begin another part.
  'multipart/form-data': (v) => v,
}

type Place = { readonly at: number; readonly length: number; readonly of: string }

function placesIn(body: Uint8Array, standIns: StandIns): Place[] {
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.length)
  const found = Object.entries(standIns).flatMap(([of, written]) => {
    const { length } = written
    const all: Place[] = []
    for (let at = bytes.indexOf(written); at >= 0; at = bytes.indexOf(written, at + length)) {
      all.push({ at, length, of })
    }
    return all
  })
  return found.sort((a, b) => a.at - b.at)
}

export type SignIn = {
  /** The names of the fields that go along. */
  readonly fields: readonly string[]
  /** The body as it goes out, or null when it would be larger than `most` bytes. */
  fill(contentOf: (field: string) => string, most: number): Uint8Array | null
}

/** null: nothing of the item goes along. `misplaced`: it stands where it may not go. */
export function readSignIn(
  standIns: StandIns | null,
  request: { readonly path: string; readonly headers: HeaderList; readonly body: Uint8Array | null },
  /** As it goes out. */
  contentType: string | undefined,
): SignIn | null | 'misplaced' {
  if (!standIns) return null
  const elsewhere = [request.path, ...request.headers.flat()].map((s) => s.toLowerCase())
  if (elsewhere.some((s) => Object.values(standIns).some((written) => s.includes(written)))) return 'misplaced'
  const { body } = request
  const places = body ? placesIn(body, standIns) : []
  if (!body || !places.length) return null
  // With a comma it is two of them, and the site may go by the other.
  const type = contentType?.includes(',') ? '' : (contentType?.split(';')[0]?.trim().toLowerCase() ?? '')
  const written = Object.hasOwn(writtenIn, type) ? writtenIn[type] : undefined
  if (!written) return 'misplaced'
  const fields = [...new Set(places.map((p) => p.of))]
  return {
    fields,
    fill(contentOf, most) {
      const real = new Map(fields.map((f) => [f, Buffer.from(written(contentOf(f)))]))
      const put = (p: Place) => real.get(p.of) ?? Buffer.alloc(0)
      // Before anything is made: a body can be nothing but stand-ins.
      const size = places.reduce((sum, p) => sum + put(p).length - p.length, body.length)
      if (size > most) return null
      let from = 0
      const parts = places.flatMap((p) => {
        const before = body.subarray(from, p.at)
        from = p.at + p.length
        return [before, put(p)]
      })
      return Buffer.concat([...parts, body.subarray(from)])
    },
  }
}
