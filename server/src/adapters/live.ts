/**
 * The live views, of a browser and of a terminal, over a WebSocket. Text messages are JSON both ways. A
 * picture or a piece of output is one binary message: the header's length (uint32), the header as JSON,
 * then the JPEG or the bytes.
 *
 * A socket outlives the request that opened it, so who is watching is asked again every second and
 * whenever they send something, not only at the start.
 */
import type { Browser } from '../actions/browser'
import type { Terminal } from '../actions/terminal'
import type { DevUpdates } from '../actions/terminal-dev'
import type { Session } from '../core/actor'
import { findSteps, longest } from '../core/browse-view'
import { devLimits } from '../core/dev-limits'
import { createAllowance } from '../core/flow'
import type { ProjectId } from '../core/ids'
import type { HangUp } from '../core/live'
import { paceChoices } from '../core/pace'
import { ProjectIdSchema, z } from '../core/schema'

/** What Bun's ServerWebSocket is to this file. */
export type LiveSocket = {
  send(data: string | Uint8Array): number
  close(code?: number, reason?: string): void
  /** Bytes sent that the browser has not taken yet. */
  getBufferedAmount(): number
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
    notch: z.boolean().optional(),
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
  z.object({ type: z.literal('go'), to: z.enum(['back', 'forward', 'reload', 'reload_fresh', 'stop']) }),
])
/** Comes back with the answer. */
const ask = z.number().int().min(0)
const want = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('feed'), log: z.string().max(40).nullable(), since: z.number().int().min(0) }),
  z.object({ kind: z.literal('close') }),
  z.object({ kind: z.literal('expand'), ref: z.number().int().min(0) }),
  z.object({ kind: z.literal('detail'), n: z.number().int().min(0) }),
  z.object({ kind: z.literal('content'), n: z.number().int().min(0) }),
  z.object({ kind: z.literal('run'), code: z.string().min(1).max(100_000) }),
])
const browserCommand = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('watch'),
    tab: z.string().max(16).nullable(),
    film: z.boolean().optional(),
    pace: z.enum(paceChoices).optional(),
  }),
  z.object({ type: z.literal('pace'), choice: z.enum(paceChoices) }),
  z.object({ type: z.literal('film_over'), why: z.enum(['stuck', 'failed']) }),
  z.object({ type: z.literal('drawn'), n: z.number().int().min(0).optional() }),
  z.object({ type: z.literal('input'), input }),
  z.object({
    type: z.literal('menu'),
    ask,
    at: z.object({ x: point, y: point }).nullable(),
    modifiers,
    word: z.boolean(),
  }),
  z.object({ type: z.literal('copy'), ask }),
  z.object({ type: z.literal('find'), ask, text: z.string().max(longest.find), step: z.enum(findSteps) }),
  z.object({ type: z.literal('zoom'), zoom: z.number().min(0.25).max(5) }),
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
  z.object({ type: z.literal('devtools'), ask, tab: z.string().max(16), want }),
])

const id = z.string().max(16)
const terminalCommand = z.discriminatedUnion('type', [
  z.object({ type: z.literal('watch'), id: id.nullable() }),
  z.object({ type: z.literal('drawn') }),
  z.object({ type: z.literal('input'), id, data: z.string().max(100_000) }),
  z.object({
    type: z.literal('resize'),
    id,
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(4).max(300),
  }),
])

/** The page comes back after 1001, a server going away, and gives up on 4401. */
export const liveClosed: Readonly<Record<HangUp, { readonly code: number; readonly reason: string }>> = {
  not_allowed: { code: 4401, reason: 'no longer allowed' },
  closing: { code: 1001, reason: 'closing' },
}
const recheckMs = 1000

type Sink = {
  tell(message: object): void
  show(head: object, body: Uint8Array): void
  end(why: HangUp): void
}
/** What actions/ hands out for one watching person. */
type Viewer<C> = {
  command(c: C): void
  /** Whether they still may. */
  holds(): boolean
  close(): void
}

/** null when this session may not watch this project's browser: the route answers not_found. */
export const openBrowserLive = (browser: Browser, session: Session, projectId: string) =>
  open(projectId, browserCommand, (id, sink) => browser.live(session, id, sink))
export const openTerminalLive = (terminal: Terminal, session: Session, projectId: string) =>
  open(projectId, terminalCommand, (id, sink) => terminal.live(session, id, sink))

/**
 * What a server in development tells an app's page, and back. `holds`: whether they may still look. null:
 * no such server. The page is told so by the refusal, and asks again until there is one.
 */
export async function openDevLive(
  listen: (sink: { said(data: string): void; end(why: HangUp): void }) => Promise<DevUpdates | null>,
  holds: () => boolean,
): Promise<LiveHandler | null> {
  let socket: LiveSocket | null = null
  let ended: HangUp | null = null
  const waiting: string[] = []
  const end = (why: HangUp) => {
    ended ??= why
    socket?.close(liveClosed[ended].code, liveClosed[ended].reason)
  }
  // Someone who takes less than is said gets no growing pile of old updates: the page starts over instead.
  const said = (data: string) => {
    if (!socket) return void waiting.push(data)
    if (ended) return
    if (socket.getBufferedAmount() > devLimits.behindBytes) return end('closing')
    socket.send(data)
  }
  const { told } = devLimits
  const may = {
    bytes: createAllowance({ size: told.bytes, perMs: told.perMs }),
    messages: createAllowance({ size: told.messages, perMs: told.perMs }),
  }
  const updates = await listen({ said, end })
  if (!updates) return null
  const stillAllowed = () => {
    let why: HangUp = 'not_allowed'
    try {
      if (holds()) return true
    } catch (e) {
      console.error('dev server: could not ask whether they still may watch', e)
      why = 'closing'
    }
    end(why)
    return false
  }
  let timer: ReturnType<typeof setInterval> | null = null
  return {
    open(s) {
      socket = s
      if (ended) return end(ended)
      for (const data of waiting.splice(0)) s.send(data)
      timer = setInterval(stillAllowed, recheckMs)
    },
    message(data) {
      if (ended || typeof data !== 'string') return
      if (!may.messages(1) || !may.bytes(Buffer.byteLength(data))) return end('closing')
      if (stillAllowed()) updates.send(data)
    },
    close() {
      if (timer) clearInterval(timer)
      updates.close()
    },
  }
}

function open<C>(
  projectId: string,
  command: z.ZodType<C>,
  watch: (id: ProjectId, sink: Sink) => Viewer<C> | null,
): LiveHandler | null {
  const id = ProjectIdSchema.safeParse(projectId)
  if (!id.success) return null
  let socket: LiveSocket | null = null
  const waiting: (string | Uint8Array)[] = []
  const send = (data: string | Uint8Array) => {
    if (socket) socket.send(data)
    else waiting.push(data)
  }
  const sink: Sink = {
    tell: (message) => send(JSON.stringify(message)),
    show(head, body) {
      const header = Buffer.from(JSON.stringify(head))
      const length = Buffer.alloc(4)
      length.writeUInt32BE(header.length)
      send(Buffer.concat([length, header, body]))
    },
    end: (why) => socket?.close(liveClosed[why].code, liveClosed[why].reason),
  }
  const viewer = watch(id.data, sink)
  if (!viewer) return null
  let checkedAt = Date.now()
  const stillAllowed = () => {
    if (Date.now() - checkedAt < 200) return true
    checkedAt = Date.now()
    let why: HangUp = 'not_allowed'
    try {
      if (viewer.holds()) return true
    } catch (e) {
      // Not known is not a no: they are let go for now, and asked who they are when they come back.
      console.error('live view: could not ask whether they still may watch', e)
      why = 'closing'
    }
    viewer.close()
    sink.end(why)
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
