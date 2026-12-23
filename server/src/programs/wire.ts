/**
 * How aina talks to a program beside it, over one Unix socket. A frame on the wire: header length and
 * body length (uint32 each), the header as JSON, then the body as raw bytes.
 */

/** Everything one side may ask of the other, by name. */
export type RequestTable = Readonly<Record<string, { readonly in: object; readonly out: object }>>

export type Asked<R> = {
  readonly [N in keyof R & string]: R[N] extends { readonly in: infer I }
    ? { readonly id: number; readonly name: N; readonly input: I }
    : never
}[keyof R & string]
export type EventOf<E> = {
  readonly [N in keyof E & string]: { readonly event: N; readonly value: E[N] }
}[keyof E & string]
export type Said<E> =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly code: string; readonly detail: string }
  | EventOf<E>

/** A refusal or a fault with a name. `detail` is a name or a list, never a whole sentence. */
export class ProgramFailure<C extends string = string> extends Error {
  constructor(
    readonly code: C,
    readonly detail: string = '',
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

const noBody = new Uint8Array(0)
export const maxFrame = 64 * 1024 * 1024

/** Throws `too_large` for what the other side would hang up on, so only the one who sends it is told no. */
export function encodeFrame(
  header: object,
  body: Uint8Array = noBody,
  /** What the other side's `frameReader` takes. */
  most: number = maxFrame,
): Buffer {
  const head = Buffer.from(JSON.stringify(header))
  if (head.length + body.length > most) throw new ProgramFailure('too_large')
  const lengths = Buffer.alloc(8)
  lengths.writeUInt32BE(head.length, 0)
  lengths.writeUInt32BE(body.length, 4)
  return Buffer.concat([lengths, head, body])
}

export const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Feed it what the socket gives; it calls back once per whole frame. Throws on what no side sends. */
export function frameReader<T>(
  /** Whether this is something the other side says at all. */
  isHeader: (header: Readonly<Record<string, unknown>>) => boolean,
  onFrame: (header: T, body: Buffer) => void,
  /** For a side that runs what others wrote: it gets less room to fill. */
  most: number = maxFrame,
): (chunk: Uint8Array) => void {
  let held: Buffer[] = []
  let size = 0
  let need = 8
  return (chunk) => {
    held.push(Buffer.from(chunk))
    size += chunk.length
    if (size < need) return
    let all = Buffer.concat(held)
    for (;;) {
      need = 8
      if (all.length < need) break
      const [head, body] = [all.readUInt32BE(0), all.readUInt32BE(4)]
      if (head + body > most) throw new Error('frame too large')
      need = 8 + head + body
      if (all.length < need) break
      const header: unknown = JSON.parse(all.toString('utf8', 8, 8 + head))
      if (!isObject(header) || !isHeader(header)) throw new Error('not a header')
      onFrame(header as T, all.subarray(8 + head, need))
      all = all.subarray(need)
    }
    held = all.length ? [all] : []
    size = all.length
  }
}
