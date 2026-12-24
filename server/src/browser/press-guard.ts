/**
 * What an agent presses is judged as it lands. The page can move something else under the pointer, or put it in
 * focus, at any moment after it was looked at, so the last look is in the page itself (script.ts), before the
 * page hears of the press. In every document of the tab, and in those that start while the press goes on.
 */
import type { Json } from './cdp'
import { type Frames, isolatedWorld, type Place, type Session } from './frames'
import { BrowserFailure } from './protocol'
import { armGuard, disarmGuard, heldJudged, heldNode, type Judged } from './script'

type Send = (method: string, params: Json, session: Session) => Promise<Json>
/** Sends what the page may act on. */
export type Sending = (send: () => Promise<unknown>) => Promise<unknown>
export type Held = { readonly place: Place; readonly judged: Judged }

/** `sentAt`: when the press itself was sent. Until then the page has only seen the mouse move. */
type Armed = {
  readonly id: number
  readonly on: Map<Session, Promise<unknown>>
  sentAt: number | null
  /** Settles once the page is through with what was sent. */
  sent: Promise<unknown> | null
}

export function createPressGuard(send: Send, frames: Frames) {
  let presses = 0
  /** The press that goes on, with the script each session runs in new documents. */
  let armed: Armed | null = null

  const run = (source: string, session: Session) =>
    send(
      'Page.addScriptToEvaluateOnNewDocument',
      { source, worldName: isolatedWorld, runImmediately: true },
      session,
    ).then((r) => r.identifier)
  const forget = (identifier: unknown, session: Session) =>
    send('Page.removeScriptToEvaluateOnNewDocument', { identifier }, session)
  const arm = (a: Armed, session: Session) => {
    const done = run(armGuard(a.id), session)
    a.on.set(session, done)
    return done.catch((e: unknown) => {
      // A frame that is gone has nothing left to press.
      if (!(e instanceof Error && e.message.startsWith('Session with given id not found'))) throw e
    })
  }

  /** `queued`: nobody heard that the page is through with it. */
  async function disarm(a: Armed, queued: boolean) {
    if (armed === a) armed = null
    const off = disarmGuard(a.id, queued ? a.sentAt : null)
    const end = async (session: Session) => forget(await run(off, session), session)
    const each = [...a.on].map(([session, identifier]) =>
      // Told at once, and once more after no new document starts with it: a frame can be slow to say it began.
      Promise.allSettled([end(session), identifier.then((i) => forget(i, session)).then(() => end(session))]),
    )
    await Promise.all(each)
  }

  /** What was kept from the page, if anything was. */
  async function held(): Promise<Held | null> {
    const all = await frames.list()
    const found = await Promise.all(
      all.map(async (f) => {
        try {
          const node = await frames.given(f, heldNode)
          if (!node) return null
          const judged = (await frames.evaluate(f, heldJudged, 2_000)) as Judged
          return { place: { frame: f.id, node: node.backendNodeId }, judged }
        } catch (e) {
          // The press took the frame, or the page in it, somewhere else.
          if (e instanceof BrowserFailure && e.code === 'timeout') throw e
          return null
        }
      }),
    )
    return found.find((h) => h !== null) ?? null
  }

  return {
    /**
     * Does `press`, which sends by `Sending`, with every document of the tab on guard. null: nothing was kept
     * from the page.
     */
    async during(press: (sending: Sending) => Promise<void>): Promise<Held | null> {
      const a: Armed = { id: ++presses, on: new Map(), sentAt: null, sent: null }
      armed = a
      let queued = false
      try {
        await Promise.all(frames.sessions().map((session) => arm(a, session)))
        await press((send) => {
          a.sentAt = Date.now()
          a.sent = send()
          return a.sent
        })
        return await held()
      } catch (e) {
        queued = e instanceof BrowserFailure && (e.code === 'timeout' || e.code === 'interrupted')
        throw e
      } finally {
        await disarm(a, queued)
        // Whoever took over is not to wait in one frame for a press that another frame heard, however late.
        if (queued)
          a.sent?.then(
            () => disarm(a, false),
            () => undefined,
          )
      }
    },
    /**
     * The tab is somebody else's from here on, and what they press is not judged. `outstanding`: also when the
     * press was sent and the page has still not answered.
     */
    release(outstanding: boolean) {
      if (!armed || (armed.sentAt !== null && !outstanding)) return
      void disarm(armed, true)
    },
    /** A frame from another site, held before its first script. */
    attached(session: Session) {
      if (armed) void arm(armed, session).catch(() => undefined)
    },
  }
}
export type PressGuard = ReturnType<typeof createPressGuard>
