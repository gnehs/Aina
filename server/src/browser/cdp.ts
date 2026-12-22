/** The DevTools protocol over the two pipes Chromium was started with. No port is ever opened. */
import type { Readable, Writable } from 'node:stream'
import { BrowserFailure } from './protocol'

/** Parameters and results are Chromium's own JSON; the few fields used are read where they are used. */
export type Json = { readonly [key: string]: unknown }
export type CdpEvent = { readonly method: string; readonly params: Json; readonly sessionId: string | null }
/** An event too long to take in. `requestId` is all that is known of it: whoever waits for it can be answered. */
export type CdpTooLong = {
  readonly method: string
  readonly requestId: string | null
  readonly sessionId: string | null
}

type Waiting = { resolve(value: Json): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }
type Message = {
  readonly id?: number
  readonly method?: string
  readonly params?: Json
  readonly result?: Json
  readonly error?: { readonly message: string }
  readonly sessionId?: string
}

/** The page can hold its own thread for as long as it likes; a call into it never waits longer. */
const callMs = 20_000
/**
 * A page decides how much is in one message: Chromium passes on the whole body of a request it made, twice.
 * The largest that is of use is one of 4 MB, all of it characters that JSON writes with six.
 */
const longestMessage = 32 * 1024 * 1024
const keptOfTooLong = 1024

/** What Chromium itself wrote before and after everything the page had a hand in. */
function edgesOf(head: string, tail: string) {
  const event = head.match(/^\{"method":"([\w.]+)","params":\{(?:"requestId":"([^"\\]+)")?/)
  return {
    id: Number(head.match(/^\{"id":(\d+)[,}]/)?.[1] ?? Number.NaN),
    method: event?.[1] ?? null,
    requestId: event?.[2] ?? null,
    sessionId: tail.match(/,"sessionId":"(\w+)"\}$/)?.[1] ?? null,
  }
}

/** Splits what the pipe gives into messages. One past the limit is never held whole: only its two ends are. */
function messageReader(onMessage: (whole: string) => void, onTooLong: (head: string, tail: string) => void) {
  let held: Buffer[] = []
  let size = 0
  let ends: { readonly head: Buffer; tail: Buffer } | null = null
  const endOf = (pieces: Buffer[]) => Buffer.from(Buffer.concat(pieces).subarray(-keptOfTooLong))
  function take(piece: Buffer) {
    size += piece.length
    if (ends) {
      ends.tail = endOf([ends.tail, piece])
      return
    }
    held.push(piece)
    if (size <= longestMessage) return
    ends = { head: Buffer.from(Buffer.concat(held).subarray(0, keptOfTooLong)), tail: endOf(held) }
    held = []
  }
  return (chunk: Buffer) => {
    let start = 0
    for (;;) {
      const end = chunk.indexOf(0, start)
      if (end === -1) break
      take(chunk.subarray(start, end))
      if (ends) onTooLong(ends.head.toString('utf8'), ends.tail.toString('utf8'))
      else onMessage(Buffer.concat(held).toString('utf8'))
      ends = null
      held = []
      size = 0
      start = end + 1
    }
    if (start < chunk.length) take(Buffer.from(chunk.subarray(start)))
  }
}

export function connectCdp(
  to: Writable,
  from: Readable,
  onEvent: (e: CdpEvent) => void,
  onTooLong: (e: CdpTooLong) => void = () => undefined,
) {
  const waiting = new Map<number, Waiting>()
  let nextId = 0
  let closed = false

  const receive = (m: Message) => {
    if (m.id === undefined) {
      if (m.method) onEvent({ method: m.method, params: m.params ?? {}, sessionId: m.sessionId ?? null })
      return
    }
    const w = waiting.get(m.id)
    if (!w) return
    waiting.delete(m.id)
    clearTimeout(w.timer)
    if (m.error) w.reject(new Error(m.error.message))
    else w.resolve(m.result ?? {})
  }
  const read = messageReader(
    (whole) => receive(JSON.parse(whole) as Message),
    (head, tail) => {
      const { id, method, requestId, sessionId } = edgesOf(head, tail)
      if (method) return onTooLong({ method, requestId, sessionId })
      const w = waiting.get(id)
      if (!w) return
      waiting.delete(id)
      clearTimeout(w.timer)
      w.reject(new BrowserFailure('too_large'))
    },
  )
  from.on('data', read)
  to.on('error', () => undefined)
  from.on('error', () => undefined)

  return {
    send(method: string, params: Json = {}, sessionId: string | null = null, timeoutMs = callMs): Promise<Json> {
      if (closed) return Promise.reject(new BrowserFailure('crashed'))
      const id = ++nextId
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id)
          reject(new BrowserFailure('timeout', method))
        }, timeoutMs)
        waiting.set(id, { resolve, reject, timer })
        to.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`)
      })
    },
    /** Chromium is gone: everything still waiting fails now. */
    end() {
      closed = true
      for (const w of waiting.values()) {
        clearTimeout(w.timer)
        w.reject(new BrowserFailure('crashed'))
      }
      waiting.clear()
    },
  }
}
export type Cdp = ReturnType<typeof connectCdp>
