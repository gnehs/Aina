/** The DevTools protocol over the two pipes Chromium was started with. No port is ever opened. */
import type { Readable, Writable } from 'node:stream'
import { BrowserFailure } from './protocol'

/** Parameters and results are Chromium's own JSON; the few fields used are read where they are used. */
export type Json = { readonly [key: string]: unknown }
export type CdpEvent = { readonly method: string; readonly params: Json; readonly sessionId: string | null }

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

export function connectCdp(to: Writable, from: Readable, onEvent: (e: CdpEvent) => void) {
  const waiting = new Map<number, Waiting>()
  let nextId = 0
  let closed = false
  let held: Buffer[] = []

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
  from.on('data', (chunk: Buffer) => {
    let start = 0
    for (;;) {
      const end = chunk.indexOf(0, start)
      if (end === -1) break
      held.push(chunk.subarray(start, end))
      const whole = Buffer.concat(held).toString('utf8')
      held = []
      start = end + 1
      receive(JSON.parse(whole) as Message)
    }
    if (start < chunk.length) held.push(Buffer.from(chunk.subarray(start)))
  })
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
