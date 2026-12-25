/**
 * What one tab says in its console and asks of the network, collected from the moment somebody wants to
 * know. In memory only, and gone with the tab.
 */
import { randomUUID } from 'node:crypto'
import { consoleLevels } from '../core/browse'
import type { Json } from './cdp'
import type { Mask } from './devtools-mask'
import type {
  AgentLook,
  AgentSeen,
  ConsoleEntry,
  Content,
  DevtoolsAnswer,
  DevtoolsWant,
  Feed,
  From,
  Header,
  Level,
  Piece,
  RequestEntry,
} from './devtools-types'
import { lineOf, pieceOf, type RemoteObject, sourceOf, stackOf } from './devtools-values'

export const devtoolsPolicy = {
  messages: 1_000,
  requests: 500,
  /** Of one message. */
  textChars: 10_000,
  pieces: 500,
  /** Of all that is kept for a tab. Many long messages leave sooner than a thousand short ones. */
  totalChars: 4_000_000,
  headerChars: 32_000,
  /** Requests known only by their headers so far. */
  headersAlone: 50,
  urlChars: 2_000,
  /** Of what is a word or two unless a page makes it longer: a method, a type, a reason, where it comes from. */
  wordChars: 300,
  contentChars: 1_000_000,
  /** Objects of the page that can still be opened. Each one is kept alive in the page. */
  handles: 5_000,
  described: 200,
  properties: 200,
  /** Of one answer to the panel. */
  feedEntries: 400,
  feedChars: 300_000,
  agentEntries: 100,
  agentTextChars: 4_000,
  agentChars: 20_000,
  /** Of each of the two contents of one request. */
  agentContentChars: 10_000,
  /**
   * Of a longer content only this much is masked: all of a million takes most of a second with many passwords. The end
   * of that is never shown, where the cut may have left a part of one.
   */
  maskedChars: 100_000,
  maskedEndChars: 10_000,
  /** Messages within a second before collecting stops until the next one. */
  floodMessages: 20_000,
  floodPauseMs: 1_000,
  tellMs: 100,
  runMs: 10_000,
} as const
const policy = devtoolsPolicy

/** Whose doing it is. Fixed when it happens: what came of a person's turn is never an agent's to read. */
type By = 'person' | 'agent'
type Kept<T> = { entry: T; readonly by: By; chars: number }
type Line = Kept<ConsoleEntry> & { readonly session: string; readonly exception: string | null }
type Ask = Kept<RequestEntry> & {
  readonly track: Track
  readonly startedAt: number
  readonly loader: string
  /** Whether Chromium sends the headers that really went over the network, in an event of their own. */
  extra: boolean
  /** The person was in control at some time before it was over, so what came back may hold their doing. */
  overlapped: boolean
  statusText: string
  requestHeaders: readonly Header[]
  responseHeaders: readonly Header[]
  waitMs: number | null
}
/** One request and the ones it was sent on to. Their events share an id. */
type Track = {
  /** Of the headers here, counted once there is a request they belong to. */
  chars: number
  readonly id: string
  readonly hops: Ask[]
  /** In the order of the hops, but often before them. */
  readonly sent: (readonly Header[])[]
  readonly got: (readonly Header[])[]
  /** Where its body can be asked for. */
  session: string
}
type Context = { readonly frame: string; readonly origin: string }

export type DevtoolsOptions = {
  readonly send: (method: string, params: Json, session: string, timeoutMs?: number) => Promise<Json>
  /** The tab's own frame, whose messages need no label. */
  readonly mainFrame: () => string | null
  /** A worker whose own session is collected from. */
  readonly knowsWorker: (target: string) => boolean
  readonly personActs: () => boolean
  /** Up to when what happened was the person's doing, although they have given the tab back since. */
  readonly personUntil: () => number
  /** The person who watches has something new to ask for. */
  readonly tell: () => void
}

const domains = ['Runtime', 'Log', 'Network'] as const
const settings: Readonly<Record<(typeof domains)[number], Json>> = {
  Runtime: {},
  Log: {},
  Network: { maxTotalBufferSize: 32e6, maxResourceBufferSize: 4e6, maxPostDataSize: 0 },
}
const levelOf: Readonly<Record<string, Level>> = {
  debug: 'debug',
  verbose: 'debug',
  warning: 'warning',
  error: 'error',
  assert: 'error',
}
/** These say where they were called from. The others only name the line. */
const withStack = new Set(['error', 'warning', 'trace', 'assert'])

const cutText = (s: string, most: number) => (s.length > most ? `${s.slice(0, most)}…` : s)
/** Everything a page can put a long text into goes through one of these before it is kept. */
const word = (s: unknown) => cutText(String(s ?? ''), policy.wordChars)
const labelOf = (from: From | null): From | null => from && { ...from, name: word(from.name) }
function cutPieces(pieces: readonly Piece[]): Piece[] {
  let left: number = policy.textChars
  const out: Piece[] = []
  for (const p of pieces.slice(0, policy.pieces)) {
    if (left <= 0) break
    out.push(p.text.length > left ? { ...p, text: cutText(p.text, left) } : p)
    left -= p.text.length
  }
  return out
}
function headersOf(raw: unknown): Header[] {
  let left: number = policy.headerChars
  const out: Header[] = []
  for (const [name, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    if (left <= 0) break
    const named = cutText(name, policy.wordChars)
    const text = cutText(String(value), left)
    out.push([named, text])
    left -= named.length + text.length
  }
  return out
}
const sum = <T>(all: readonly T[], sizeOf: (t: T) => number) => all.reduce((n, t) => n + sizeOf(t), 0)
const headerChars = (all: readonly Header[]) => sum(all, ([name, value]) => name.length + value.length)
/** What an entry holds besides its text, so that very many tiny ones count as well. */
const entryChars = 100
const lineChars = (e: ConsoleEntry) =>
  entryChars +
  sum(e.pieces, (p) => p.text.length + 20) +
  sum(e.stack, (s) => s.length) +
  (e.source?.length ?? 0) +
  (e.from?.name.length ?? 0)
type RequestWords = Pick<RequestEntry, 'method' | 'url' | 'type' | 'mime' | 'failure' | 'from'>
const requestChars = (e: RequestWords) =>
  entryChars + sum([e.method, e.url, e.type, e.mime, e.failure, e.from?.name], (s) => s?.length ?? 0)
/** Whether two messages say the same, so that one can stand for both. */
const isSame = (a: ConsoleEntry, b: ConsoleEntry) =>
  a.type === b.type &&
  a.level === b.level &&
  a.source === b.source &&
  a.depth === b.depth &&
  a.from?.kind === b.from?.kind &&
  a.from?.name === b.from?.name &&
  a.pieces.length === b.pieces.length &&
  a.pieces.every((p, i) => p.text === b.pieces[i]?.text)
const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : '')
/** null: not the address of a website. */
const webOrigin = (url: string) => (/^https?:/i.test(url) && URL.canParse(url) ? new URL(url).origin : null)
const isBad = (r: RequestEntry) => r.state === 'failed' || (r.status ?? 0) >= 400

export function createDevtools(opts: DevtoolsOptions) {
  let log = randomUUID()
  let seq = 0
  let nextN = 1
  let page = 1
  let chars = 0
  let lines: Line[] = []
  let asks: Ask[] = []
  const tracks = new Map<string, Track>()
  const contexts = new Map<string, Context>()
  const depths = new Map<string, number>()
  /** Objects of the page behind the pieces, by a number that means nothing to the page. */
  const handles = new Map<number, { readonly session: string; readonly object: string }>()
  let nextHandle = 1
  /** Sessions being collected from. Workers have a label, frames are told apart by what they send. */
  const sessions = new Map<string, From | null>()
  /** The last message of a session, to know the ones Chromium tells again when asked again. */
  const lastAt = new Map<string, number>()
  /** Sessions telling what they have said so far, before anything new, and up to when it is in the log already. */
  const replaying = new Map<string, number>()
  const replay = (session: string) => replaying.set(session, lastAt.get(session) ?? 0)
  /** Objects of those messages. Chromium does not say what is in them, as it does for new ones. */
  const bare = new Map<number, RemoteObject>()
  const wants = { person: false, agent: false }
  let flood = { second: 0, count: 0, paused: false }
  /** Something was left out of what the page open now has said. */
  let flooded = false
  let telling = false

  const wanted = () => wants.person || wants.agent
  function changed() {
    if (!wants.person || telling) return
    telling = true
    setTimeout(() => {
      telling = false
      if (wants.person) opts.tell()
    }, policy.tellMs)
  }
  const byAt = (at: number): By => (opts.personActs() || at <= opts.personUntil() ? 'person' : 'agent')

  // ——— Keeping ———

  function fit() {
    while (lines.length > policy.messages || (chars > policy.totalChars && lines.length > 1)) {
      chars -= lines.shift()?.chars ?? 0
    }
    while (asks.length > policy.requests || (chars > policy.totalChars && asks.length > 1)) {
      const gone = asks.shift()
      if (!gone) break
      const { track } = gone
      chars -= gone.chars
      track.hops.splice(0, track.hops.indexOf(gone) + 1)
      if (track.hops.length) continue
      chars -= track.chars
      tracks.delete(track.id)
    }
  }
  /** After what is kept of one has changed. */
  function weigh(ask: Ask) {
    const now =
      requestChars(ask.entry) + ask.statusText.length + headerChars([...ask.requestHeaders, ...ask.responseHeaders])
    chars += now - ask.chars
    ask.chars = now
  }

  type Said = Pick<ConsoleEntry, 'type' | 'level' | 'at'> & Partial<ConsoleEntry>
  function say(session: string, said: Said, by: By, exception: string | null = null) {
    const { source = null, stack = [], depth = 0, from = null, type, level, at } = said
    const pieces = cutPieces(said.pieces ?? [])
    const entry: ConsoleEntry = {
      n: nextN,
      seq: ++seq,
      page,
      times: 1,
      type,
      level,
      at,
      pieces,
      source,
      stack,
      depth,
      from,
    }
    // What the others said so far may come in between.
    const last = replaying.has(session) ? lines.findLast((l) => l.session === session) : lines.at(-1)
    const repeats = ['message', 'exception', 'browser'].includes(type)
    if (repeats && last && last.by === by && last.entry.page === page && isSame(last.entry, entry)) {
      // The newest object is the one that opens: an older one may be let go sooner.
      last.entry = { ...last.entry, seq, at, times: last.entry.times + 1, pieces }
      return changed()
    }
    nextN++
    const size = lineChars(entry)
    lines.push({ entry, by, session, exception, chars: size })
    chars += size
    fit()
    changed()
  }

  const handleFor = (session: string) => (o: RemoteObject) => {
    if (handles.size >= policy.handles) {
      handles.clear()
      for (const s of sessions.keys()) {
        void opts.send('Runtime.releaseObjectGroup', { objectGroup: 'console' }, s).catch(() => undefined)
      }
    }
    handles.set(nextHandle, { session, object: o.objectId ?? '' })
    if (replaying.has(session) && o.type === 'object' && o.subtype !== 'error' && !o.preview) bare.set(nextHandle, o)
    return nextHandle++
  }

  /** null: a message this log has already. */
  function told(session: string, at: number): By | null {
    if (at <= (replaying.get(session) ?? 0)) return null
    lastAt.set(session, Math.max(at, lastAt.get(session) ?? 0))
    const second = Math.floor(Date.now() / 1000)
    if (flood.second !== second) flood = { ...flood, second, count: 0 }
    if (++flood.count > policy.floodMessages && !flood.paused) pause()
    return flood.paused ? null : byAt(at)
  }

  /**
   * Chromium spends as much on passing a message on as the page does on saying it. Past this many, the
   * picture and the person's own clicks would wait behind them.
   */
  function pause() {
    flood.paused = true
    flooded = true
    const quiet = (method: string) =>
      Promise.all([...sessions.keys()].map((s) => opts.send(method, {}, s).catch(() => undefined)))
    void quiet('Runtime.disable')
    void quiet('Log.disable')
    setTimeout(async () => {
      if (!wanted()) return
      const back = [...sessions.keys()]
      for (const s of back) replay(s)
      flood = { second: 0, count: 0, paused: false }
      await Promise.all([quiet('Runtime.enable'), quiet('Log.enable')])
      for (const s of back) {
        replaying.delete(s)
        void describe(s)
      }
    }, policy.floodPauseMs)
  }

  function fromContext(session: string, id: unknown): From | null {
    const own = sessions.get(session)
    if (own) return own
    const context = contexts.get(`${session}:${id}`)
    if (!context || context.frame === opts.mainFrame()) return null
    return { kind: 'frame', name: context.origin }
  }

  // ——— What Chromium tells ———

  function onConsole(session: string, p: Json) {
    const by = told(session, Number(p.timestamp))
    if (by === null) return
    const kind = String(p.type)
    const depth = depths.get(session) ?? 0
    if (kind === 'endGroup') return void depths.set(session, Math.max(0, depth - 1))
    if (kind.startsWith('startGroup')) depths.set(session, Math.min(depth + 1, 20))
    const line = lineOf(p.args as RemoteObject[], handleFor(session))
    if (kind === 'assert') line.unshift({ text: 'Assertion failed: ', kind: 'text', ref: null })
    say(
      session,
      {
        type: kind === 'clear' ? 'cleared' : 'message',
        level: levelOf[kind] ?? 'info',
        at: Number(p.timestamp),
        pieces: kind === 'clear' ? [] : line,
        source: sourceOf({}, p.stackTrace),
        stack: withStack.has(kind) ? stackOf(p.stackTrace) : [],
        depth,
        from: fromContext(session, p.executionContextId),
      },
      by,
    )
  }

  function thrown(session: string, d: Json): Pick<ConsoleEntry, 'pieces' | 'source' | 'stack'> {
    const value = d.exception as RemoteObject | undefined
    const pieces: Piece[] = [{ text: value ? `${d.text} ` : String(d.text), kind: 'text', ref: null }]
    if (value) pieces.push({ ...pieceOf(value, handleFor(session), true), kind: 'error' })
    // An error carries its own stack in its text.
    return { pieces, source: sourceOf(d, d.stackTrace), stack: value?.subtype === 'error' ? [] : stackOf(d.stackTrace) }
  }
  function onException(session: string, p: Json) {
    const by = told(session, Number(p.timestamp))
    if (by === null) return
    const d = p.exceptionDetails as Json
    const from = fromContext(session, d.executionContextId)
    say(
      session,
      { type: 'exception', level: 'error', at: Number(p.timestamp), from, ...thrown(session, d) },
      by,
      `${session}:${d.exceptionId}`,
    )
  }

  function onLog(session: string, e: Json) {
    // A worker's messages come from the worker too, with their objects.
    if (e.source === 'worker' && opts.knowsWorker(String(e.workerId))) return
    const by = told(session, Number(e.timestamp))
    if (by === null) return
    const url = e.url ? cutText(String(e.url), policy.urlChars) : null
    say(
      session,
      {
        type: 'browser',
        level: levelOf[String(e.level)] ?? 'info',
        at: Number(e.timestamp),
        pieces: [{ text: String(e.text), kind: 'text', ref: null }],
        source: e.lineNumber === undefined ? url : sourceOf(e, e.stackTrace),
        stack: stackOf(e.stackTrace),
        from: sessions.get(session) ?? null,
      },
      by,
    )
  }

  function trackOf(id: string, session: string): Track {
    let track = tracks.get(id)
    if (!track) {
      track = { id, hops: [], sent: [], got: [], session, chars: 0 }
      tracks.set(id, track)
      // Headers may come before their request. Those whose request never comes must not pile up.
      const alone = [...tracks.values()].filter((t) => !t.hops.length)
      if (alone.length > policy.headersAlone) for (const t of alone.slice(0, -1)) tracks.delete(t.id)
    }
    return track
  }
  function addHeaders(track: Track, to: 'sent' | 'got', raw: unknown) {
    const headers = headersOf(raw)
    const size = headerChars(headers)
    track[to].push(headers)
    track.chars += size
    if (!track.hops.length) return
    chars += size
    fit()
  }
  const amend = (ask: Ask, change: Partial<RequestEntry>) => {
    ask.entry = { ...ask.entry, ...change, seq: ++seq }
    weigh(ask)
    fit()
    changed()
  }

  type Started = { id: string; session: string; url: string; method: string; type: string; at: number; by: By }
  function started(s: Started, p: Json, headers: unknown): Ask {
    const track = trackOf(s.id, s.session)
    const own = sessions.get(s.session)
    const inFrame = p.frameId !== undefined && p.frameId !== opts.mainFrame()
    const url = cutText(s.url, policy.urlChars)
    const requestHeaders = headersOf(headers)
    const ask: Ask = {
      entry: {
        n: nextN++,
        seq: ++seq,
        page,
        at: s.at,
        method: word(s.method),
        url,
        type: word(s.type),
        status: null,
        mime: '',
        size: null,
        cached: false,
        ms: null,
        state: 'pending',
        failure: null,
        from: own ?? (inFrame ? { kind: 'frame', name: word(originOf(String(p.documentURL))) } : null),
      },
      by: s.by,
      chars: 0,
      track,
      startedAt: Number(p.timestamp ?? 0),
      loader: String(p.loaderId ?? ''),
      extra: true,
      overlapped: false,
      statusText: '',
      requestHeaders,
      responseHeaders: [],
      waitMs: null,
    }
    // From here on its headers count, also those that were here before it.
    if (!track.hops.length) chars += track.chars
    track.hops.push(ask)
    asks.push(ask)
    weigh(ask)
    fit()
    changed()
    return ask
  }
  function answered(ask: Ask, r: Json, at: number, extra: boolean): Partial<RequestEntry> {
    ask.extra = extra
    ask.statusText = word(r.statusText)
    ask.responseHeaders = headersOf(r.headers)
    // `at` is when the page's program heard of it, which can be long after it is over.
    const t = r.timing as { requestTime: number; receiveHeadersEnd: number } | undefined
    const came = t && t.receiveHeadersEnd >= 0 ? t.requestTime + t.receiveHeadersEnd / 1000 : at
    ask.waitMs = Math.max(0, (came - ask.startedAt) * 1000)
    const cached = r.fromDiskCache === true || r.fromServiceWorker === true || ask.entry.cached
    return { status: Number(r.status), mime: word(r.mimeType), cached }
  }

  function onRequest(session: string, p: Json) {
    const id = String(p.requestId)
    const request = p.request as Json
    // The page Chromium shows in place of a site that did not answer loads pictures of its own.
    if (String(p.documentURL).startsWith('chrome-error:')) return
    const before = tracks.get(id)?.hops.at(-1)
    const sentOn = p.redirectResponse as Json | undefined
    if (before && sentOn) {
      const at = Number(p.timestamp)
      const size = Number(sentOn.encodedDataLength ?? 0)
      const ms = (at - before.startedAt) * 1000
      amend(before, { ...answered(before, sentOn, at, p.redirectHasExtraInfo === true), size, ms, state: 'done' })
    }
    const at = Number(p.wallTime) * 1000
    const type = String(p.type ?? 'Other')
    // Where a person's own request is sent on to is theirs as well.
    const by = before?.by === 'person' ? 'person' : byAt(at)
    started({ id, session, url: String(request.url), method: String(request.method), type, at, by }, p, request.headers)
  }

  function onNetwork(session: string, method: string, p: Json) {
    const id = String(p.requestId)
    if (method === 'Network.requestWillBeSent') return onRequest(session, p)
    if (method === 'Network.requestWillBeSentExtraInfo') {
      return addHeaders(trackOf(id, session), 'sent', p.headers)
    }
    if (method === 'Network.responseReceivedExtraInfo') {
      return addHeaders(trackOf(id, session), 'got', p.headers)
    }
    if (method === 'Network.webSocketCreated') {
      const at = Date.now()
      // This one does not say when it happened, so the moments after a person's turn count as theirs.
      const by = byAt(at - 1_000)
      started({ id, session, url: String(p.url), method: 'GET', type: 'WebSocket', at, by }, {}, {})
      return
    }
    const track = tracks.get(id)
    const ask = track?.hops.at(-1)
    if (!track || !ask) return
    const ms = Math.max(0, (Number(p.timestamp) - ask.startedAt) * 1000)
    switch (method) {
      case 'Network.requestServedFromCache':
        return amend(ask, { cached: true })
      case 'Network.responseReceived':
        track.session = session
        return amend(ask, {
          ...answered(ask, p.response as Json, Number(p.timestamp), p.hasExtraInfo === true),
          type: word(p.type),
        })
      case 'Network.loadingFinished':
        track.session = session
        // Said of the page Chromium shows in place of one that failed, too. That one stays failed.
        if (ask.entry.state === 'failed') return
        ask.overlapped = opts.personActs() || opts.personUntil() >= ask.entry.at
        return amend(ask, { size: Number(p.encodedDataLength), ms, state: 'done' })
      case 'Network.loadingFailed': {
        const cors = (p.corsErrorStatus as Json | undefined)?.corsError
        const why = String(p.blockedReason ?? p.errorText ?? '')
        return amend(ask, { ms, state: 'failed', failure: word(cors ? `${why} (${cors})` : why) })
      }
      case 'Network.webSocketHandshakeResponseReceived': {
        const r = p.response as Json
        ask.requestHeaders = headersOf(r.requestHeaders)
        ask.responseHeaders = headersOf(r.headers)
        ask.statusText = word(r.statusText)
        return amend(ask, { status: Number(r.status) })
      }
      case 'Network.webSocketFrameError':
        return amend(ask, { state: 'failed', failure: word(p.errorMessage) })
      case 'Network.webSocketClosed':
        return ask.entry.state === 'failed' ? undefined : amend(ask, { state: 'done' })
    }
  }

  // ——— Turning on and off ———

  async function collect(session: string, label: From | null) {
    if (sessions.has(session)) return
    sessions.set(session, labelOf(label))
    replay(session)
    await Promise.all(domains.map((d) => opts.send(`${d}.enable`, settings[d], session).catch(() => undefined)))
    replaying.delete(session)
    await describe(session)
  }
  /** Fills in what is inside the objects of messages from before collecting began. */
  async function describe(session: string) {
    const all = [...bare].filter(([ref]) => handles.get(ref)?.session === session)
    for (const [ref] of all) bare.delete(ref)
    const found = all.slice(-policy.described)
    if (!found.length) return
    const texts = new Map<number, string>()
    await Promise.all(
      found.map(async ([ref, { objectId }]) => {
        const params = { objectId, functionDeclaration: 'function () { return this }', generatePreview: true }
        const r = await opts.send('Runtime.callFunctionOn', params, session, 1_000).catch(() => null)
        if (r?.result) texts.set(ref, pieceOf(r.result as RemoteObject, () => ref, true).text)
      }),
    )
    for (const line of lines) {
      if (!line.entry.pieces.some((p) => p.ref !== null && texts.has(p.ref))) continue
      const pieces = line.entry.pieces.map((p) => ({ ...p, text: texts.get(p.ref ?? 0) ?? p.text }))
      line.entry = { ...line.entry, pieces: cutPieces(pieces), seq: ++seq }
      const size = lineChars(line.entry)
      chars += size - line.chars
      line.chars = size
    }
    fit()
    changed()
  }
  function forget() {
    for (const s of sessions.keys()) {
      void opts.send('Runtime.releaseObjectGroup', { objectGroup: 'console' }, s).catch(() => undefined)
      for (const d of domains) void opts.send(`${d}.disable`, {}, s).catch(() => undefined)
    }
    sessions.clear()
    clear()
    log = randomUUID()
    lines = []
    asks = []
    tracks.clear()
    lastAt.clear()
    replaying.clear()
    flooded = false
    flood = { second: 0, count: 0, paused: false }
    chars = 0
  }
  function clear() {
    handles.clear()
    bare.clear()
    contexts.clear()
    depths.clear()
  }

  function feed(want: { log: string | null; since: number }): Feed {
    const since = want.log === log ? want.since : 0
    const fresh = [...lines, ...asks].filter((k) => k.entry.seq > since).sort((a, b) => a.entry.seq - b.entry.seq)
    let size = 0
    let end = 0
    while (end < fresh.length && end < policy.feedEntries && size < policy.feedChars) size += fresh[end++]?.chars ?? 0
    const now = new Set(fresh.slice(0, end))
    return {
      log,
      page,
      seq: end < fresh.length ? (fresh[end - 1]?.entry.seq ?? since) : seq,
      more: end < fresh.length,
      flooded,
      oldest: { console: lines[0]?.entry.n ?? nextN, requests: asks[0]?.entry.n ?? nextN },
      console: lines.filter((k) => now.has(k)).map((k) => k.entry),
      requests: asks.filter((k) => now.has(k)).map((k) => k.entry),
    }
  }

  async function expand(ref: number): Promise<DevtoolsAnswer> {
    const handle = handles.get(ref)
    if (!handle) return { kind: 'gone' }
    const { session, object } = handle
    const params = { objectId: object, ownProperties: true, generatePreview: true }
    const r = await opts.send('Runtime.getProperties', params, session).catch(() => null)
    if (!r) return { kind: 'gone' }
    type Found = { name: string; value?: RemoteObject; get?: RemoteObject; set?: RemoteObject }
    const refOf = handleFor(session)
    const named = (found: unknown, inner: boolean) =>
      ((found ?? []) as Found[]).map((f) => ({
        name: cutText(f.name, 200),
        // Reading it would run the page's code.
        value: f.value ? pieceOf(f.value, refOf, false) : { text: '(…)', kind: 'word' as const, ref: null },
        inner,
      }))
    const all = [...named(r.result, false), ...named(r.privateProperties, true), ...named(r.internalProperties, true)]
    const shown = all.slice(0, policy.properties)
    return {
      kind: 'properties',
      properties: shown.map((p) => ({ ...p, value: { ...p.value, text: cutText(p.value.text, policy.textChars) } })),
      more: all.length - shown.length,
    }
  }

  const askOf = (n: number) => asks.find((a) => a.entry.n === n)
  /** The headers that went over the network, once Chromium has told them, instead of those the page gave. */
  function overNetwork(ask: Ask): { sent: readonly Header[]; got: readonly Header[] } {
    const { hops, sent, got } = ask.track
    const at = hops.slice(0, hops.indexOf(ask)).filter((h) => h.extra).length
    return {
      sent: (ask.extra ? sent[at] : undefined) ?? ask.requestHeaders,
      got: (ask.extra ? got[at] : undefined) ?? ask.responseHeaders,
    }
  }
  async function contents(ask: Ask): Promise<{ request: Content; response: Content }> {
    const { id, session, hops } = ask.track
    const text = (s: string): Content => ({
      text: s.slice(0, policy.contentChars),
      cut: s.length > policy.contentChars,
    })
    const [sent, got] = await Promise.all([
      opts.send('Network.getRequestPostData', { requestId: id }, session).catch(() => null),
      // Of the ones on the way there is none, and the last one's must not pass for theirs.
      hops.at(-1) === ask ? opts.send('Network.getResponseBody', { requestId: id }, session).catch(() => null) : null,
    ])
    // Sent on while this was asked, the body would be another address's.
    const body = hops.at(-1) === ask ? String(got?.body ?? '') : ''
    // Chromium 156 answers with nothing for what a page took as a Blob.
    const lost =
      body === '' && ask.responseHeaders.some(([n, v]) => n.toLowerCase() === 'content-length' && Number(v) > 0)
    return {
      request: sent?.postData ? text(String(sent.postData)) : null,
      response: !got || lost ? null : got.base64Encoded ? { binary: Math.floor((body.length * 3) / 4) } : text(body),
    }
  }

  function run(session: string, code: string) {
    // Never before what was said in the same millisecond, of which Chromium counts the parts.
    const now = () => Math.max(Date.now(), lastAt.get(session) ?? 0)
    say(
      session,
      { type: 'command', level: 'info', at: now(), pieces: [{ text: code, kind: 'text', ref: null }] },
      'person',
    )
    const params = {
      expression: code,
      replMode: true,
      generatePreview: true,
      includeCommandLineAPI: true,
      userGesture: true,
      objectGroup: 'console',
      timeout: policy.runMs,
    }
    void opts.send('Runtime.evaluate', params, session, policy.runMs * 2).then(
      (r) => {
        const at = now()
        if (r.exceptionDetails) {
          return say(
            session,
            { type: 'result', level: 'error', at, ...thrown(session, r.exceptionDetails as Json) },
            'person',
          )
        }
        const pieces = [pieceOf(r.result as RemoteObject, handleFor(session), false)]
        say(session, { type: 'result', level: 'info', at, pieces }, 'person')
      },
      () => say(session, { type: 'result', level: 'error', at: now() }, 'person'),
    )
  }

  function look(want: AgentLook, mask: Mask, fresh: boolean): AgentSeen {
    const text = want.contains.toLowerCase()
    const least = consoleLevels.indexOf(want.level)
    // Matched after hiding, or the search itself would tell what is hidden.
    const holds = (...parts: (string | null)[]) => !text || parts.some((p) => p?.toLowerCase().includes(text))
    const mine = <K extends Kept<ConsoleEntry> | Kept<RequestEntry>>(all: readonly K[]) =>
      all.filter(
        ({ by, entry }) => by === 'agent' && (want.since === null ? entry.page === page : entry.seq > want.since),
      )
    const from = (f: From | null) => f && { ...f, name: mask.url(f.name) }
    function newest<T>(all: readonly T[], sizeOf: (t: T) => number) {
      let left: number = policy.agentChars
      let start = all.length
      for (const t of all.slice(-policy.agentEntries).reverse()) {
        left -= sizeOf(t)
        // The newest is shown whatever its size. No single one comes near the limit.
        if (left < 0 && start < all.length) break
        start--
      }
      return { shown: all.slice(start), omitted: start }
    }
    const asRequest = ({ entry: { seq: _, page: __, at: ___, ...e } }: Ask) => ({
      ...e,
      url: mask.url(e.url),
      failure: e.failure && mask.text(e.failure),
      from: from(e.from),
    })
    const rest = { latest: seq, fresh, flooded, origin: null, contents: null }
    if (want.show === 'request') {
      const one = asks.filter((a) => a.by === 'agent' && a.entry.n === want.request)
      const origin = one[0] ? webOrigin(one[0].entry.url) : null
      return { ...rest, origin, omitted: 0, lines: [], requests: one.map(asRequest) }
    }
    if (want.show === 'network') {
      const found = mine(asks)
        .filter(({ entry }) => consoleLevels.indexOf(isBad(entry) ? 'error' : 'info') >= least)
        .map(asRequest)
        .filter((r) => holds(r.url, r.method, r.type))
      const { shown, omitted } = newest(found, requestChars)
      return { ...rest, omitted, lines: [], requests: shown }
    }
    const found = mine(lines)
      // Frames and workers tell what they said before collecting began one after another.
      .sort((a, b) => a.entry.at - b.entry.at)
      .filter(({ entry }) => consoleLevels.indexOf(entry.level) >= least)
      .map(({ entry: e }) => ({
        n: e.n,
        type: e.type,
        level: e.level,
        text: cutText(mask.text(e.pieces.map((p) => p.text).join('')), policy.agentTextChars),
        times: e.times,
        source: e.source && mask.place(e.source),
        stack: e.stack.map((s) => {
          const [, name = '', place = ''] = s.match(/^(.*) \((.*)\)$/s) ?? [null, s, '']
          return `${mask.text(name)} (${mask.place(place)})`
        }),
        from: from(e.from),
      }))
      .filter((l) => holds(l.text, l.source))
    const { shown, omitted } = newest(found, (l) =>
      sum([l.text, ...l.stack, l.source, l.from?.name], (s) => s?.length ?? 0),
    )
    return { ...rest, omitted, lines: shown, requests: [] }
  }

  return {
    get wanted() {
      return wanted()
    },
    get seq() {
      return seq
    },
    /** Errors since then that an agent may know of. */
    errorsSince: (since: number) =>
      lines.filter((k) => k.by === 'agent' && k.entry.level === 'error' && k.entry.seq > since).length,

    /** Everything the tab consists of now. More comes with `attach`. */
    async open(who: keyof typeof wants, now: readonly (readonly [session: string, label: From | null])[]) {
      wants[who] = true
      await Promise.all(now.map(([session, label]) => collect(session, label)))
    },
    closed(who: keyof typeof wants) {
      wants[who] = false
      if (!wanted()) forget()
    },
    /** A page, frame or worker that starts now. Asked for before it is let go, so nothing is missed. */
    attach: (session: string, label: From | null) => (wanted() ? collect(session, label) : Promise.resolve()),
    detach(session: string) {
      sessions.delete(session)
      lastAt.delete(session)
    },
    /** The process behind the tab is gone. What it said stays. */
    asleep() {
      sessions.clear()
      lastAt.clear()
      clear()
      for (const a of asks) if (a.entry.state === 'pending') amend(a, { state: 'failed', failure: 'net::ERR_ABORTED' })
    },
    navigated(loader: string) {
      page++
      flooded = false
      for (const a of asks) if (loader && a.loader === loader) amend(a, { page })
      changed()
    },

    /** Something was said that could not be taken in. */
    missed() {
      flooded = true
      changed()
    },
    event(session: string, method: string, params: Json) {
      if (!sessions.has(session)) return
      if (method.startsWith('Network.')) return onNetwork(session, method, params)
      switch (method) {
        case 'Runtime.consoleAPICalled':
          return onConsole(session, params)
        case 'Runtime.exceptionThrown':
          return onException(session, params)
        case 'Log.entryAdded':
          return onLog(session, params.entry as Json)
        case 'Runtime.exceptionRevoked': {
          // Handled after all, a moment later.
          const line = lines.findLast((l) => l.exception === `${session}:${params.exceptionId}`)
          if (line) line.entry = { ...line.entry, level: 'debug', seq: ++seq }
          return changed()
        }
        case 'Runtime.executionContextCreated': {
          const c = params.context as { id: number; origin: string; auxData?: { frameId?: string } }
          contexts.set(`${session}:${c.id}`, { frame: c.auxData?.frameId ?? '', origin: word(c.origin) })
          return
        }
        case 'Runtime.executionContextDestroyed':
          return void contexts.delete(`${session}:${params.executionContextId}`)
        case 'Runtime.executionContextsCleared':
          depths.delete(session)
          for (const key of contexts.keys()) if (key.startsWith(`${session}:`)) contexts.delete(key)
          return
      }
    },

    async answer(want: Exclude<DevtoolsWant, { kind: 'close' }>, session: string): Promise<DevtoolsAnswer> {
      switch (want.kind) {
        case 'feed':
          return { kind: 'feed', ...feed(want) }
        case 'expand':
          return expand(want.ref)
        case 'run':
          run(session, want.code)
          return { kind: 'done' }
        case 'detail': {
          const ask = askOf(want.n)
          if (!ask) return { kind: 'gone' }
          const { sent, got } = overNetwork(ask)
          const { statusText, waitMs } = ask
          return { kind: 'detail', requestHeaders: sent, responseHeaders: got, statusText, waitMs }
        }
        case 'content': {
          const ask = askOf(want.n)
          return ask ? { kind: 'content', ...(await contents(ask)) } : { kind: 'gone' }
        }
      }
    },

    /**
     * `isOwn`: whether an address is of the page an agent made that this tab is for. `readable`: the websites
     * whose answers the person agreed to let the agent read in this tab.
     */
    async agentLook(
      want: AgentLook,
      maskOf: () => Mask,
      fresh: boolean,
      signal: AbortSignal,
      isOwn: (url: string) => boolean,
      readable: readonly string[],
    ): Promise<AgentSeen> {
      if (want.show === 'request') {
        const seen = look(want, maskOf(), fresh)
        const ask = seen.requests.length ? askOf(want.request ?? 0) : undefined
        if (!ask) return seen
        const own = isOwn(ask.entry.url)
        // Compared whole: another scheme, port or host that only looks like it is another website.
        if (!own && !(seen.origin !== null && readable.includes(seen.origin))) return seen
        if (!own && (ask.entry.state !== 'done' || ask.overlapped)) {
          return { ...seen, contents: { of: 'site', response: null } }
        }
        const { request, response } = await contents(ask)
        const mask = maskOf()
        const shown = (c: Content): Content => {
          if (!c || !('text' in c)) return c
          const long = c.text.length > policy.maskedChars
          const masked = mask.text(long ? c.text.slice(0, policy.maskedChars) : c.text)
          const end = long ? Math.max(0, masked.length - policy.maskedEndChars) : masked.length
          return {
            text: masked.slice(0, Math.min(end, policy.agentContentChars)),
            cut: c.cut || c.text.length > policy.agentContentChars,
          }
        }
        return {
          ...seen,
          contents: own
            ? { of: 'app', request: shown(request), response: shown(response) }
            : { of: 'site', response: shown(response) },
        }
      }
      const until = Date.now() + want.waitMs
      for (;;) {
        const at = seq
        const seen = look(want, maskOf(), fresh)
        if (seen.lines.length || seen.requests.length) return seen
        do {
          if (Date.now() >= until || signal.aborted) return seen
          await new Promise((r) => setTimeout(r, policy.tellMs))
        } while (seq === at)
      }
    },
  }
}
export type Devtools = ReturnType<typeof createDevtools>
