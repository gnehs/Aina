/**
 * The live view of a browser over a WebSocket. Text messages are JSON both ways. A picture is one binary
 * message: the header's length (uint32), the header as JSON, then the JPEG.
 *
 * A socket outlives the request that opened it, so who is watching is asked again every second and
 * whenever they send something, not only at the start.
 */
import type { Browser, LiveSink } from '../actions/browser'
import type { Session } from '../core/actor'
import { ProjectIdSchema, z } from '../core/schema'

/** What Bun's ServerWebSocket is to this file. */
export type LiveSocket = {
  send(data: string | Uint8Array): number
  close(code?: number, reason?: string): void
}
export type LiveHandler = {
  open(socket: LiveSocket): void
  message(data: string | Uint8Array): void
  close(): void
}

const point = z.number().finite().min(-10_000).max(10_000)
const modifiers = z.number().int().min(0).max(15)
const short = z.string().max(32)
const input = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pointer'),
    kind: z.enum(['move', 'down', 'up', 'wheel']),
    x: point,
    y: point,
    button: z.enum(['none', 'left', 'middle', 'right']),
    buttons: z.number().int().min(0).max(31),
    clicks: z.number().int().min(0).max(3),
    modifiers,
    dx: point,
    dy: point,
  }),
  z.object({
    type: z.literal('touch'),
    kind: z.enum(['start', 'move', 'end', 'cancel']),
    points: z.array(z.object({ x: point, y: point, id: z.number().int().min(0).max(100) })).max(5),
  }),
  z.object({
    type: z.literal('key'),
    kind: z.enum(['down', 'up']),
    key: short,
    code: short,
    keyCode: z.number().int().min(0).max(255),
    text: short,
    modifiers,
  }),
  z.object({ type: z.literal('text'), text: z.string().max(20_000) }),
  z.object({ type: z.literal('compose'), text: z.string().max(1000) }),
  z.object({ type: z.literal('go'), to: z.enum(['back', 'forward', 'reload']) }),
])
/** Comes back with the answer. */
const ask = z.number().int().min(0)
const command = z.discriminatedUnion('type', [
  z.object({ type: z.literal('watch'), tab: z.string().max(16).nullable() }),
  z.object({ type: z.literal('drawn') }),
  z.object({ type: z.literal('input'), input }),
  z.object({
    type: z.literal('menu'),
    ask,
    at: z.object({ x: point, y: point }).nullable(),
    modifiers,
    word: z.boolean(),
  }),
  z.object({ type: z.literal('copy'), ask }),
  z.object({
    type: z.literal('resize'),
    size: z
      .object({
        width: z.number().int().min(200).max(2560),
        height: z.number().int().min(200).max(1350),
        touch: z.boolean(),
        sharp: z.boolean(),
      })
      .nullable(),
  }),
  z.object({ type: z.literal('dialog'), accept: z.boolean(), text: z.string().max(2000) }),
])

export const liveClosed = { code: 4401, reason: 'no longer allowed' } as const
const recheckMs = 1000

/** null when this session may not watch this project's browser: the route answers not_found. */
export function openLive(browser: Browser, session: Session, projectId: string): LiveHandler | null {
  const id = ProjectIdSchema.safeParse(projectId)
  if (!id.success) return null
  let socket: LiveSocket | null = null
  const waiting: (string | Uint8Array)[] = []
  const send = (data: string | Uint8Array) => {
    if (socket) socket.send(data)
    else waiting.push(data)
  }
  const sink: LiveSink = {
    tell: (message) => send(JSON.stringify(message)),
    show(head, jpeg) {
      const header = Buffer.from(JSON.stringify(head))
      const length = Buffer.alloc(4)
      length.writeUInt32BE(header.length)
      send(Buffer.concat([length, header, jpeg]))
    },
    end: () => socket?.close(liveClosed.code, liveClosed.reason),
  }
  const viewer = browser.live(session, id.data, sink)
  if (!viewer) return null
  let checkedAt = Date.now()
  const stillAllowed = () => {
    if (Date.now() - checkedAt < 200) return true
    checkedAt = Date.now()
    if (viewer.holds()) return true
    viewer.close()
    sink.end()
    return false
  }
  let timer: ReturnType<typeof setInterval> | null = null
  return {
    open(s) {
      socket = s
      for (const data of waiting.splice(0)) s.send(data)
      timer = setInterval(stillAllowed, recheckMs)
    },
    message(data) {
      if (typeof data !== 'string' || !stillAllowed()) return
      let raw: unknown
      try {
        raw = JSON.parse(data)
      } catch {
        return
      }
      const c = command.safeParse(raw)
      if (c.success) viewer.command(c.data)
    },
    close() {
      if (timer) clearInterval(timer)
      viewer.close()
    },
  }
}
