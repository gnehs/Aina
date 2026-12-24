/**
 * What the server and a child say to each other, over a socket pair only the two of them have. A frame:
 * header length and body length (uint32 each), the header as JSON, then the body as raw bytes.
 *
 * Not Bun's own IPC: its messages are JavaScript objects the engine rebuilds from the sender's bytes, and
 * the sender is the side that may have been broken into. This side reads two numbers and some JSON.
 */

import type { Language } from '../core/languages'

/** What the server says. A job's body is its input as JSON; an answer's is what was asked for. */
export type ToChild =
  | { readonly type: 'job'; readonly job: string; readonly language: Language }
  | { readonly type: 'answer'; readonly ok: boolean }

export type FromChild =
  /** It has locked itself in and may be given work. */
  | { readonly type: 'ready' }
  /** It could not lock itself in. Nobody else's content ever reaches it. */
  | { readonly type: 'open'; readonly why: OpenReason; readonly detail: string }
  /** Results, as JSON in the body. */
  | { readonly type: 'partial' }
  | { readonly type: 'done'; readonly rssMb: number }
  | { readonly type: 'failed'; readonly message: string }
  /** Asked while a job runs; each gets one answer (files.ts). */
  | { readonly type: 'read'; readonly path: string }
  | { readonly type: 'resolve'; readonly specifier: string; readonly from: string }
  | { readonly type: 'write' }

/** Why a child is not locked in. `leak`: it says it is, and could still do something it must not. */
const reasons = [
  'no_seccomp',
  'seccomp_refused',
  'sandbox_refused',
  'unsupported',
  'no_list',
  'leak',
  'crashed',
] as const
export type OpenReason = (typeof reasons)[number]
const openReasons = new Set<string>(reasons)

const isText = (v: unknown): v is string => typeof v === 'string'

/** What a child said, or null when no child of ours says that. */
export function saidBy(bytes: Uint8Array): FromChild | null {
  let m: unknown
  try {
    m = JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch {
    return null
  }
  if (typeof m !== 'object' || m === null) return null
  const h = m as Readonly<Record<string, unknown>>
  switch (h.type) {
    case 'ready':
    case 'partial':
    case 'write':
      return { type: h.type }
    case 'open':
      return isText(h.why) && openReasons.has(h.why) && isText(h.detail)
        ? { type: 'open', why: h.why as OpenReason, detail: h.detail }
        : null
    case 'done':
      return typeof h.rssMb === 'number' ? { type: 'done', rssMb: h.rssMb } : null
    case 'failed':
      return isText(h.message) ? { type: 'failed', message: h.message } : null
    case 'read':
      return isText(h.path) ? { type: 'read', path: h.path } : null
    case 'resolve':
      return isText(h.specifier) && isText(h.from) ? { type: 'resolve', specifier: h.specifier, from: h.from } : null
    default:
      return null
  }
}

export const lengths = 8
export const maxHead = 64 * 1024

/** The head of a frame. The body follows as it is, in as many pieces as one likes, so a large one is not copied. */
export function headOf(header: ToChild | FromChild, bodyLength = 0): Buffer {
  const text = Buffer.from(JSON.stringify(header))
  const head = Buffer.allocUnsafe(lengths + text.length)
  head.writeUInt32BE(text.length, 0)
  head.writeUInt32BE(bodyLength, 4)
  text.copy(head, lengths)
  return head
}

/**
 * Feed it what arrives; it calls back once per whole frame. `most` is the longest body taken: a child that
 * announces more is refused before a byte of it is kept.
 */
export function frames(
  most: number,
  onFrame: (header: FromChild, body: Buffer) => void,
  refuse: (why: 'too_large' | 'crashed') => void,
) {
  let need = lengths
  let part: 'lengths' | 'head' | 'body' = 'lengths'
  let held: Buffer[] = []
  let size = 0
  let header: FromChild | null = null
  let sizes = { head: 0, body: 0 }
  let dead = false

  function take(): void {
    const all = held.length === 1 && held[0] ? held[0] : Buffer.concat(held)
    held = []
    size = 0
    if (part === 'lengths') {
      sizes = { head: all.readUInt32BE(0), body: all.readUInt32BE(4) }
      if (sizes.head > maxHead) fail('crashed')
      else if (sizes.body > most) fail('too_large')
      ;[part, need] = ['head', sizes.head]
    } else if (part === 'head') {
      header = saidBy(all)
      if (!header) fail('crashed')
      ;[part, need] = ['body', sizes.body]
    } else {
      const said = header
      ;[part, need, header] = ['lengths', lengths, null]
      if (said) onFrame(said, all)
    }
  }
  function fail(why: 'too_large' | 'crashed') {
    dead = true
    refuse(why)
  }

  return (chunk: Uint8Array): void => {
    let rest = Buffer.from(chunk)
    while (!dead) {
      const missing = need - size
      if (rest.length < missing) {
        if (rest.length) held.push(rest)
        size += rest.length
        return
      }
      held.push(rest.subarray(0, missing))
      rest = rest.subarray(missing)
      take()
    }
  }
}
