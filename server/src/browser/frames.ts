/**
 * The frames of one tab. A frame from another site runs in its own process and has its own DevTools
 * session; the rest share their parent's. Everything here speaks of elements as (frame, backend node id)
 * and works out which session that is.
 */
import type { Json } from './cdp'
import { BrowserFailure } from './protocol'
import { script } from './script'

export type FrameId = string
export type Session = string
/** An element: Chromium's own number for it within its frame's process. */
export type Place = { readonly frame: FrameId; readonly node: number }
/** What is on top somewhere. `added`: it is there only by what styles add to it, as `::after`. */
export type Hit = Place & { readonly added: boolean }
export type Frame = {
  readonly id: FrameId
  readonly session: Session
  readonly parent: FrameId | null
  readonly url: string
}

type Point = { readonly x: number; readonly y: number }
type Lie = Point & { readonly right: readonly [number, number]; readonly down: readonly [number, number] }

type FrameTree = {
  readonly frame: { readonly id: string; readonly parentId?: string; readonly url: string }
  readonly childFrames?: readonly FrameTree[]
}

/** What Chromium says of an element. */
type Described = {
  readonly backendNodeId: number
  /** Of an element that holds a frame. */
  readonly frameId?: string
  readonly shadowRoots?: readonly { readonly backendNodeId: number; readonly shadowRootType?: string }[]
  /** Of what styles add to an element, as `::after`. */
  readonly pseudoType?: string
}
/** What Chromium lists of the pages in one process, for finding what a node is in. */
type Listed = {
  readonly documents: readonly {
    readonly nodes: {
      readonly parentIndex: readonly number[]
      readonly backendNodeId: readonly number[]
      readonly pseudoType?: { readonly index: readonly number[] }
    }
  }[]
}

/** Ours in every page, by name. */
export const isolatedWorld = 'aina'
/** Frames read per page: an advert-heavy page has dozens, and only a few matter. A press looks at all. */
export const maxFrames = 40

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
    const others = [...remote.values()].map(async (r) => ({
      ...r,
      tree: await send('Page.getFrameTree', {}, r.session).catch(() => null),
    }))
    for (const { tree, session, parent } of await Promise.all(others)) {
      if (tree) walk(tree.frameTree as FrameTree, session, parent)
    }
    return out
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

  /**
   * How a frame lies on the page: its corner, and where one pixel of its own to the right and one down lead.
   * The page may show it larger, smaller or turned.
   */
  async function lie(f: Frame, all: readonly Frame[]): Promise<Lie> {
    const parent = all.find((p) => p.id === f.parent)
    if (!parent) return { x: 0, y: 0, right: [1, 0], down: [0, 1] }
    const holder = await owner(f, parent)
    // Chromium measures from the corner of the topmost frame in the same process.
    let root = parent
    while (root.parent !== null) {
      const above = all.find((p) => p.id === root.parent)
      if (!above || above.session !== root.session) break
      root = above
    }
    const [{ model }, { width, height }, on] = await Promise.all([
      send('DOM.getBoxModel', { backendNodeId: holder.node }, parent.session),
      call<{ width: number; height: number }>(holder, script.room),
      lie(root, all),
    ])
    const [x = 0, y = 0, x1 = 0, y1 = 0, , , x3 = 0, y3 = 0] = (model as { content: number[] }).content
    if (!width || !height) throw new BrowserFailure('not_visible')
    const right = [(x1 - x) / width, (y1 - y) / width] as const
    const down = [(x3 - x) / height, (y3 - y) / height] as const
    const turned = ([dx, dy]: readonly [number, number]) =>
      [dx * on.right[0] + dy * on.down[0], dx * on.right[1] + dy * on.down[1]] as const
    const corner = turned([x, y])
    return { x: on.x + corner[0], y: on.y + corner[1], right: turned(right), down: turned(down) }
  }
  /** A place in a frame, on the page. */
  async function onPage(f: Frame, all: readonly Frame[], { x, y }: Point): Promise<Point> {
    const l = await lie(f, all)
    return { x: l.x + x * l.right[0] + y * l.down[0], y: l.y + x * l.right[1] + y * l.down[1] }
  }
  /** A place on the page, in a frame. */
  function within(l: Lie, { x, y }: Point): Point {
    const [dx, dy] = [x - l.x, y - l.y]
    const size = l.right[0] * l.down[1] - l.right[1] * l.down[0]
    if (!size) throw new BrowserFailure('not_visible')
    return { x: (dx * l.down[1] - dy * l.down[0]) / size, y: (dy * l.right[0] - dx * l.right[1]) / size }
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
    awaitPromise = false,
  ): Promise<unknown> {
    const contextId = await worldOf(f)
    const ask = { expression, contextId, returnByValue: true, awaitPromise, timeout: timeoutMs }
    const r = await send('Runtime.evaluate', ask, f.session, timeoutMs + 1_000)
    if (r.exceptionDetails) throw new BrowserFailure('timeout', 'evaluate')
    return (r.result as { value?: unknown }).value
  }

  /** The element one of script.ts's functions gives in a frame. */
  async function given(f: Frame, fn: string, on: Json | null = null): Promise<Described | null> {
    const where = on ?? { executionContextId: await worldOf(f) }
    const r = await send('Runtime.callFunctionOn', { functionDeclaration: fn, ...where, arguments: [] }, f.session)
    const { objectId } = r.result as { objectId?: string }
    if (!objectId) return null
    return (await send('DOM.describeNode', { objectId }, f.session)).node as Described
  }

  /** The focused element of the frame that has focus. */
  async function active(fn: string): Promise<Place> {
    const all = await list()
    let frame = all[0]
    for (;;) {
      if (!frame) throw new BrowserFailure('stale_ref')
      const f: Frame = frame
      let n = await given(f, fn)
      // The page's scripts cannot see into a closed shadow root, and neither can ours.
      for (;;) {
        const root = n?.shadowRoots?.find((s) => s.shadowRootType === 'closed')
        if (!root) break
        const objectId = await resolve({ frame: f.id, node: root.backendNodeId }, f.session)
        const inside = await given(f, 'function() { return this.activeElement }', { objectId })
        if (!inside) break
        n = inside
      }
      if (!n) throw new BrowserFailure('stale_ref')
      const { frameId, backendNodeId } = n
      const inner: Frame | undefined = frameId ? all.find((x) => x.id === frameId) : undefined
      if (!inner || inner.id === f.id) return { frame: f.id, node: backendNodeId }
      frame = inner
    }
  }

  /** Hit testing counts from the top of the document, everything else from what is showing. */
  async function scrolled(f: Frame): Promise<Point> {
    const contextId = await worldOf(f)
    const r = await send(
      'Runtime.evaluate',
      { expression: '({ x: scrollX, y: scrollY })', contextId, returnByValue: true },
      f.session,
    )
    return (r.result as { value: Point }).value
  }

  /**
   * The element itself where styles added to it: no script can be given a `::after`, and the page hears of a
   * press on it as one on its element. Chromium says whose it is only in a list of everything.
   */
  async function elementOf(node: number, session: Session): Promise<{ node: number; added: boolean }> {
    const ask = (method: string, params: Json) =>
      send(method, params, session).catch((e) => {
        // Chromium does not know the node or the frame any more.
        throw e instanceof BrowserFailure ? e : new BrowserFailure('stale_ref')
      })
    const { pseudoType } = (await ask('DOM.describeNode', { backendNodeId: node })).node as Described
    if (!pseudoType) return { node, added: false }
    const { documents } = (await ask('DOMSnapshot.captureSnapshot', { computedStyles: [] })) as Listed
    for (const { nodes } of documents) {
      let i = nodes.backendNodeId.indexOf(node)
      if (i < 0) continue
      const pseudo = new Set(nodes.pseudoType?.index)
      while (pseudo.has(i)) i = nodes.parentIndex[i] ?? -1
      const element = nodes.backendNodeId[i]
      if (element !== undefined) return { node: element, added: true }
    }
    // It went away between the two.
    throw new BrowserFailure('stale_ref')
  }

  /** What is on top at a point of the page, however many frames deep. */
  async function at(x: number, y: number): Promise<Hit> {
    const all = await list()
    let frame = all[0]
    for (;;) {
      if (!frame) throw new BrowserFailure('not_visible')
      const f: Frame = frame
      const [l, by] = await Promise.all([lie(f, all), scrolled(f)])
      const own = within(l, { x, y })
      const hit = await send(
        'DOM.getNodeForLocation',
        { x: Math.round(own.x + by.x), y: Math.round(own.y + by.y) },
        f.session,
      ).catch(() => {
        throw new BrowserFailure('not_visible')
      })
      const place = { frame: String(hit.frameId ?? f.id), ...(await elementOf(Number(hit.backendNodeId), f.session)) }
      const inside = all.filter((c) => c.parent === place.frame && c.session !== f.session)
      let inner: Frame | undefined
      for (const c of inside) {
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
    onPage,
    call,
    evaluate,
    active,
    given,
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
