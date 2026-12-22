/**
 * The frames of one tab. A frame from another site runs in its own process and has its own DevTools
 * session; the rest share their parent's. Everything here speaks of elements as (frame, backend node id)
 * and works out which session that is.
 */
import type { Json } from './cdp'
import { BrowserFailure } from './protocol'

export type FrameId = string
export type Session = string
/** An element: Chromium's own number for it within its frame's process. */
export type Place = { readonly frame: FrameId; readonly node: number }
export type Frame = {
  readonly id: FrameId
  readonly session: Session
  readonly parent: FrameId | null
  readonly url: string
}

type FrameTree = {
  readonly frame: { readonly id: string; readonly parentId?: string; readonly url: string }
  readonly childFrames?: readonly FrameTree[]
}

/** Ours in every page, by name. */
export const isolatedWorld = 'aina'
/** Frames read per page: an advert-heavy page has dozens, and only a few matter. */
const maxFrames = 40

export function createFrames(
  send: (method: string, params: Json, session: Session, timeoutMs?: number) => Promise<Json>,
  main: Session,
) {
  /** Sessions of frames from other sites, by the frame each starts at. */
  const remote = new Map<FrameId, { session: Session; parent: FrameId | null; url: string }>()

  async function list(): Promise<Frame[]> {
    const out: Frame[] = []
    const walk = (t: FrameTree, session: Session, parent: FrameId | null) => {
      out.push({ id: t.frame.id, session, parent, url: t.frame.url })
      for (const c of t.childFrames ?? []) if (!remote.has(c.frame.id)) walk(c, session, t.frame.id)
    }
    const { frameTree } = await send('Page.getFrameTree', {}, main)
    walk(frameTree as FrameTree, main, null)
    for (const [, r] of [...remote].slice(0, maxFrames)) {
      const tree = await send('Page.getFrameTree', {}, r.session).catch(() => null)
      if (tree) walk(tree.frameTree as FrameTree, r.session, r.parent)
    }
    return out.slice(0, maxFrames)
  }

  async function find(id: FrameId): Promise<Frame> {
    const f = (await list()).find((x) => x.id === id)
    if (!f) throw new BrowserFailure('stale_ref')
    return f
  }

  /** The element that holds a frame, in its parent. */
  async function owner(f: Frame, parent: Frame): Promise<Place> {
    const { backendNodeId } = await send('DOM.getFrameOwner', { frameId: f.id }, parent.session)
    return { frame: parent.id, node: Number(backendNodeId) }
  }

  /** Where a frame's top left corner is on the page. */
  async function origin(f: Frame, all: readonly Frame[]): Promise<{ x: number; y: number }> {
    const parent = all.find((p) => p.id === f.parent)
    if (!parent) return { x: 0, y: 0 }
    const holder = await owner(f, parent)
    const { model } = await send('DOM.getBoxModel', { backendNodeId: holder.node }, parent.session)
    const [x = 0, y = 0] = (model as { content: number[] }).content
    // Chromium measures from the corner of the topmost frame in the same process.
    let root = parent
    while (root.parent !== null) {
      const above = all.find((p) => p.id === root.parent)
      if (!above || above.session !== root.session) break
      root = above
    }
    const at = await origin(root, all)
    return { x: x + at.x, y: y + at.y }
  }

  /** Where our functions run in a frame: beside the page's own scripts, out of their reach. */
  async function worldOf(f: { id: FrameId; session: Session }): Promise<unknown> {
    const r = await send('Page.createIsolatedWorld', { frameId: f.id, worldName: isolatedWorld }, f.session)
    return r.executionContextId
  }

  async function resolve(p: Place, session: Session): Promise<string> {
    const executionContextId = await worldOf({ id: p.frame, session })
    const { object } = await send('DOM.resolveNode', { backendNodeId: p.node, executionContextId }, session).catch(
      () => {
        throw new BrowserFailure('stale_ref')
      },
    )
    return String((object as { objectId: string }).objectId)
  }

  /** Runs one of script.ts's functions on an element. `with_` is a second element, passed first. */
  async function call<T>(p: Place, fn: string, args: readonly unknown[] = [], with_: Place | null = null): Promise<T> {
    const { session } = await find(p.frame)
    const objectId = await resolve(p, session)
    const other = with_ ? [{ objectId: await resolve(with_, session) }] : []
    const r = await send(
      'Runtime.callFunctionOn',
      {
        objectId,
        functionDeclaration: fn,
        arguments: [...other, ...args.map((value) => ({ value }))],
        returnByValue: true,
      },
      session,
    )
    if (r.exceptionDetails) throw new BrowserFailure('stale_ref')
    return (r.result as { value: T }).value
  }

  /** Runs an expression in a frame, for no longer than `timeoutMs`: a page can make anything take forever. */
  async function evaluate(
    f: { id: FrameId; session: Session },
    expression: string,
    timeoutMs: number,
  ): Promise<unknown> {
    const contextId = await worldOf(f)
    const ask = { expression, contextId, returnByValue: true, timeout: timeoutMs }
    const r = await send('Runtime.evaluate', ask, f.session, timeoutMs + 1_000)
    if (r.exceptionDetails) throw new BrowserFailure('timeout', 'evaluate')
    return (r.result as { value?: unknown }).value
  }

  /** The focused element of the frame that has focus. */
  async function active(fn: string): Promise<Place> {
    const all = await list()
    let frame = all[0]
    for (;;) {
      if (!frame) throw new BrowserFailure('stale_ref')
      const f: Frame = frame
      const executionContextId = await worldOf(f)
      const r = await send(
        'Runtime.callFunctionOn',
        { functionDeclaration: fn, executionContextId, arguments: [] },
        f.session,
      )
      const { objectId } = r.result as { objectId: string }
      const { node } = await send('DOM.describeNode', { objectId }, f.session)
      const n = node as { backendNodeId: number; frameId?: string }
      const inner: Frame | undefined = n.frameId ? all.find((x) => x.id === n.frameId) : undefined
      if (!inner || inner.id === f.id) return { frame: f.id, node: n.backendNodeId }
      frame = inner
    }
  }

  /** Hit testing counts from the top of the document, everything else from what is showing. */
  async function scrolled(f: Frame): Promise<{ x: number; y: number }> {
    const contextId = await worldOf(f)
    const r = await send(
      'Runtime.evaluate',
      { expression: '({ x: scrollX, y: scrollY })', contextId, returnByValue: true },
      f.session,
    )
    return (r.result as { value: { x: number; y: number } }).value
  }

  /** What is on top at a point of the page, however many frames deep. */
  async function at(x: number, y: number): Promise<Place> {
    const all = await list()
    let frame = all[0]
    for (;;) {
      if (!frame) throw new BrowserFailure('not_visible')
      const f: Frame = frame
      const [o, by] = await Promise.all([origin(f, all), scrolled(f)])
      const hit = await send(
        'DOM.getNodeForLocation',
        { x: Math.round(x - o.x + by.x), y: Math.round(y - o.y + by.y) },
        f.session,
      ).catch(() => {
        throw new BrowserFailure('not_visible')
      })
      const place = { frame: String(hit.frameId ?? f.id), node: Number(hit.backendNodeId) }
      const within = all.filter((c) => c.parent === place.frame && c.session !== f.session)
      let inner: Frame | undefined
      for (const c of within) {
        const parent = all.find((p) => p.id === place.frame)
        if (parent && (await owner(c, parent).catch(() => null))?.node === place.node) inner = c
      }
      if (!inner) return place
      frame = inner
    }
  }

  return {
    list,
    find,
    owner,
    origin,
    call,
    evaluate,
    active,
    at,
    attached(id: FrameId, session: Session, parent: FrameId | null, url: string) {
      remote.set(id, { session, parent, url })
    },
    detached(session: Session) {
      for (const [id, r] of remote) if (r.session === session) remote.delete(id)
    },
    sessions: (): Session[] => [main, ...[...remote.values()].map((r) => r.session)],
  }
}
export type Frames = ReturnType<typeof createFrames>
