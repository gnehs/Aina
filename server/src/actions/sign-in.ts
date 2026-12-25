/**
 * Puts a username and a password into the body of a request, where the program wrote what stands for them
 * (docs/decisions/65). The program never has the real ones, so what would let it learn them is not sent: they
 * go in no address, no header and no kind of body whose rules for special characters aina does not know.
 */
import type { HeaderList, StandIns } from '../backend/contract'
import type { Login } from './secrets'

/** How each kind of body writes a text inside another. */
const writtenIn: Readonly<Record<string, (value: string) => string>> = {
  'application/json': (v) => JSON.stringify(v).slice(1, -1),
  'application/x-www-form-urlencoded': (v) => new URLSearchParams([['', v]]).toString().slice(1),
  // A part is as it is. Neither a username nor a password has a line's end, so neither can begin another part.
  'multipart/form-data': (v) => v,
}

type Place = { readonly at: number; readonly length: number; readonly of: keyof Login }

function placesIn(body: Uint8Array, standIns: StandIns): Place[] {
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.length)
  const found = (['username', 'password'] as const).flatMap((of) => {
    const { length } = standIns[of]
    const all: Place[] = []
    for (let at = bytes.indexOf(standIns[of]); at >= 0; at = bytes.indexOf(standIns[of], at + length)) {
      all.push({ at, length, of })
    }
    return all
  })
  return found.sort((a, b) => a.at - b.at)
}

export type SignIn = {
  /** The body as it goes out, or null when it would be larger than `most` bytes. */
  fill(login: Login, most: number): Uint8Array | null
}

/** null: nothing of the login goes along. `misplaced`: it stands where it may not go. */
export function readSignIn(
  standIns: StandIns | null,
  request: { readonly path: string; readonly headers: HeaderList; readonly body: Uint8Array | null },
  /** As it goes out. */
  contentType: string | undefined,
): SignIn | null | 'misplaced' {
  if (!standIns) return null
  const elsewhere = [request.path, ...request.headers.flat()].map((s) => s.toLowerCase())
  if (elsewhere.some((s) => s.includes(standIns.username) || s.includes(standIns.password))) return 'misplaced'
  const { body } = request
  const places = body ? placesIn(body, standIns) : []
  if (!body || !places.length) return null
  // With a comma it is two of them, and the site may go by the other.
  const type = contentType?.includes(',') ? '' : (contentType?.split(';')[0]?.trim().toLowerCase() ?? '')
  const written = Object.hasOwn(writtenIn, type) ? writtenIn[type] : undefined
  if (!written) return 'misplaced'
  return {
    fill(login, most) {
      const real = { username: Buffer.from(written(login.username)), password: Buffer.from(written(login.password)) }
      // Before anything is made: a body can be nothing but stand-ins.
      const size = places.reduce((sum, p) => sum + real[p.of].length - p.length, body.length)
      if (size > most) return null
      let from = 0
      const parts = places.flatMap((p) => {
        const before = body.subarray(from, p.at)
        from = p.at + p.length
        return [before, real[p.of]]
      })
      return Buffer.concat([...parts, body.subarray(from)])
    },
  }
}
