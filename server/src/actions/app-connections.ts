/**
 * The services an app's server side may have aina call, with a key that only aina ever holds
 * (docs/decisions/28). The program names a connection from its aina.json and a path; aina decides here
 * whether that may go, adds the key on the way out and takes it out of whatever comes back.
 *
 * Neither the app's pages, its program, an agent nor another member can read a key back: it leaves this
 * file only for the wire.
 */
import type { IncomingHttpHeaders } from 'node:http'
import type { Apps } from '../apps/service'
import type { EnvAnswer, EnvCall, HeaderList, UnitKey } from '../backend/contract'
import type { WriteMeta } from '../changes/committer'
import type { AppManifest } from '../core/apps'
import { type AppConnection, type Connections, connectionDetail, connectionOf } from '../core/connections'
import { fail } from '../core/errors'
import { isHeaderName, overridesMethod, reservedHeader } from '../core/headers'
import type { NodeId, ProjectId, UserId } from '../core/ids'
import { isPublicIp, parseIp } from '../core/ip'
import { appsRun } from '../core/lifecycle'
import { opens } from '../core/reach'
import { whileAllowed } from '../core/streams'
import { text } from '../core/text'
import type { Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { AppKey, KeyHolder } from '../store/app-keys'
import type { ProjectStores } from '../store/project-store'
import type { Vault } from '../store/vault'
import { recordReach } from './app-reach'
import { createMask } from './mask'
import { type Outbound, readTarget, type Streamed } from './outbound'

export type ConnectCaller = {
  readonly projectId: ProjectId
  readonly app: NodeId
  /** Whose process this is. null: a schedule, a webhook or a visitor, which may use the `project` key only. */
  readonly person: UserId | null
  /** `connect` of the aina.json of the version that is running, not of the newest commit. */
  readonly declared: AppManifest['connect']
  /** Anything but `live` sends GET and HEAD only. */
  readonly mode: UnitKey['mode']
}
type ConnectCall = Extract<EnvCall, { kind: 'connect' }>
export type AppConnections = {
  send(caller: ConnectCaller, call: ConnectCall, signal: AbortSignal): Promise<EnvAnswer>
}

export const connectionPolicy = {
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as readonly string[],
  /** What one request may carry out. */
  bodyBytes: 10 * 1024 * 1024,
  pathChars: 8_000,
  headers: 50,
  headerChars: 32_000,
  minKeyChars: 8,
  maxKeyChars: 8_000,
} as const

/** Of an answer's headers, those the program is given. Cookies and whatever else signs someone in are not. */
const passedOn = [
  'accept-ranges',
  'cache-control',
  'content-disposition',
  'content-language',
  'content-length',
  'content-range',
  'content-type',
  'date',
  'etag',
  'expires',
  'last-modified',
  'link',
  'location',
  'retry-after',
]

/** A piece of one of these cannot be a piece of an answer that writes the request back. SVG is text. */
const binaryType = /^\s*(video|audio|image(?!\/svg))\//i

/** Those that write a key's letters as ASCII does. In any other it would not be found. */
const likeAscii =
  /^(utf-?8|us-ascii|ascii|latin-?1|iso-?8859-\d+|windows-\d+|cp125\d|koi8-[ru]|macintosh)$|^(big5(-hkscs)?|gbk|gb2312|gb18030|euc-(jp|kr|tw)|shift[_-]jis)$/i
const charsets = (type: string) => [...type.matchAll(/charset[^=]*=\s*["']?([^"';,\s]*)/gi)].map((m) => m[1] ?? '')

/** Whether the key would be found in this answer's body, wherever the other side wrote it back. */
function searchable(status: number, headers: IncomingHttpHeaders): boolean {
  const type = headers['content-type'] ?? ''
  if (!charsets(type).every((name) => likeAscii.test(name))) return false
  // A part may hold half of the key, and the next request the other half.
  const part = status === 206 || (status !== 416 && headers['content-range'] !== undefined)
  return !part || binaryType.test(type)
}

/** Where `path` leads on this connection, or null when it is not a path below its address. */
function addressOf(origin: string, path: string): string | null {
  // A parser reads `\` as `/`, drops tabs and line ends, and walks up at `..`: none of them may get there.
  if (path.length > connectionPolicy.pathChars || !path.startsWith('/') || path.startsWith('//')) return null
  if ([...path].some((c) => c < ' ' || c === '\x7f' || c === '\\' || c === '#')) return null
  const [before = ''] = path.split('?')
  if (before.split('/').some((part) => /^(\.|%2e){1,2}$/i.test(part))) return null
  const url = new URL(`${origin}${path}`)
  return url.origin === origin && !url.username && !url.password ? url.href : null
}

/** The program's headers as they go out, without those that are aina's to write. null: not headers at all. */
function headersOut(list: HeaderList, keyHeader: string | undefined): Record<string, string> | null {
  if (list.length > connectionPolicy.headers) return null
  const out = new Map<string, string>()
  let size = 0
  for (const [name, value] of list) {
    size += name.length + value.length
    if (size > connectionPolicy.headerChars || !isHeaderName(name) || !/^[\t\x20-\x7e\x80-\xff]*$/.test(value)) {
      return null
    }
    const low = name.toLowerCase()
    // It could have the answer written in letters the key is not looked for in, and so could `accept`.
    if (reservedHeader(low) || overridesMethod(low) || low === keyHeader || low === 'accept-charset') continue
    const before = out.get(low)
    const asked = low === 'accept' ? value.replace(/;\s*charset[^;,]*/gi, '') : value
    out.set(low, before === undefined ? asked : `${before}, ${asked}`)
  }
  return Object.fromEntries(out)
}

type Secret = { readonly header: string; readonly prefix: string; readonly value: string }
type Refused = keyof typeof text.appConnections.failed

export type KeyState = 'none' | 'set' | 'read_only' | 'stale'

export function createAppConnections(deps: {
  aina: AinaDb
  stores: ProjectStores
  vault: Vault
  outbound: Outbound
  apps: Apps['project']
  now: () => Date
  log?: (message: string) => void
}) {
  const { aina, vault, outbound } = deps
  const place = (app: NodeId, name: string, holder: KeyHolder, c: AppConnection) =>
    JSON.stringify(['app_key', app, name, holder, c.url, c.key?.header])

  /** What is on its way out or coming back, to end when its project is deleted. */
  const sending = new Set<{ readonly project: ProjectId; readonly stop: AbortController }>()

  /** Whether a key was pasted for this connection just as it is declared: anything else, and it is pasted again. */
  const pastedFor = (key: AppKey, c: AppConnection) =>
    key.url === c.url && key.header === c.key?.header && key.prefix === c.key.prefix && key.declaredWrite === c.write

  /** The key to send, when this may go now: null for a connection without one, or why it may not. */
  function ready(caller: ConnectCaller, name: string, c: AppConnection, reads: boolean): Secret | null | Refused {
    const { app, projectId, person } = caller
    const project = aina.project(projectId)
    if (!project || !appsRun(project.lifecycle)) return 'not_connected'
    if (!aina.appReach.isOpen(app, c.url)) return 'not_agreed'
    if (person !== null) {
      const user = aina.user(person)
      if (!user || user.disabled) return 'not_connected'
      if (project.owner !== person && aina.grant(person, projectId) === null) return 'not_connected'
    }
    if (!c.key) return null
    const holder: KeyHolder | null = c.key.of === 'project' ? 'project' : person
    if (holder === null) return 'not_connected'
    const key = aina.appKeys.get(app, name, holder)
    if (!key || key.projectId !== projectId || !pastedFor(key, c)) return 'not_connected'
    // Whoever pasted it lets the app read with it and nothing else.
    if (!reads && !key.write) return 'read_only_key'
    const value = vault.open(place(app, name, holder, c), key.sealed)
    return value === null ? 'not_connected' : { header: c.key.header, prefix: c.key.prefix, value }
  }

  const failed = (code: Refused): EnvAnswer => ({ kind: 'failed', code, message: text.appConnections.failed[code] })

  async function send(caller: ConnectCaller, call: ConnectCall, signal: AbortSignal): Promise<EnvAnswer> {
    const c = connectionOf(caller.declared, call.connection)
    if (!c) return failed('not_declared')
    const method = call.method.toUpperCase()
    if (!connectionPolicy.methods.includes(method)) return failed('bad_request')
    const reads = method === 'GET' || method === 'HEAD'
    if (!reads && (!c.write || caller.mode !== 'live')) return failed('read_only')
    const url = addressOf(c.url, call.path)
    const headers = headersOut(call.headers, c.key?.header)
    const body = reads ? null : call.body
    if (!url || !headers || (body?.length ?? 0) > connectionPolicy.bodyBytes) return failed('bad_request')

    const may = () => ready(caller, call.connection, c, reads)
    const secret = may()
    if (typeof secret === 'string') return failed(secret)
    const fixed = readTarget(c.url)?.target
    const mask = secret && createMask(secret.prefix, secret.value)

    const out = { project: caller.projectId, stop: new AbortController() }
    sending.add(out)
    const done = () => sending.delete(out)
    let sent: Streamed
    try {
      sent = await outbound.stream({
        method,
        url,
        headers,
        body,
        secret: secret && {
          header: secret.header,
          value: `${secret.prefix}${secret.value}`,
          covers: (t) => t.host === fixed?.host && t.port === fixed.port,
        },
        mayGo: (to) => to.origin === c.url,
        stop: AbortSignal.any([signal, out.stop.signal]),
      })
    } catch (e) {
      done()
      // Only its name: what an error says may quote what was being sent.
      deps.log?.(`app connection failed: ${e instanceof Error ? e.name : 'unknown'}`)
      return failed('broken')
    }
    if (!sent.ok) {
      done()
      return { kind: 'failed', code: sent.problem, message: text.appConnections.problem(sent.problem) }
    }
    const refuse = (code: Refused) => {
      done()
      void sent.body.cancel()
      return failed(code)
    }
    // Whatever was taken back while it was out counts for the answer too.
    const still = may()
    if (typeof still === 'string') return refuse(still)
    // Packed, it could not be searched. Aina asked for it unpacked.
    if (!/^(identity)?$/i.test(sent.headers['content-encoding']?.trim() ?? '')) return refuse('bad_answer')
    if (!/^(chunked)?$/i.test(sent.headers['transfer-encoding']?.trim() ?? '')) return refuse('bad_answer')
    if (mask && !searchable(sent.status, sent.headers)) return refuse('bad_answer')

    const shown = answerHeaders(sent.headers, (v) => mask?.starred(v) ?? v)
    const masked = mask ? mask.stream(sent.body) : sent.body
    const body_ = whileAllowed(masked, () => typeof may() !== 'string')
    return { kind: 'response', status: sent.status, headers: shown, body: ending(body_, done) }
  }

  const answerHeaders = (from: IncomingHttpHeaders, hide: (v: string) => string): HeaderList =>
    passedOn.flatMap((name) => {
      const value = from[name]
      return typeof value === 'string' ? [[name, hide(value)] as const] : []
    })

  // ---- what people see and decide ----

  const humanOf = (h: Handle) => (h.session.actor.kind === 'human' ? h.session.actor.userId : fail.notFound())
  const ownerOf = (h: Handle) => (humanOf(h) === h.project.owner ? h.project.owner : fail.notFound())

  function stateOf(app: NodeId, name: string, holder: KeyHolder, c: AppConnection): KeyState {
    const key = aina.appKeys.get(app, name, holder)
    if (!key) return 'none'
    if (!pastedFor(key, c) || vault.open(place(app, name, holder, c), key.sealed) === null) return 'stale'
    return c.write && !key.write ? 'read_only' : 'set'
  }

  /** An address inside the network written as one, which no admin has opened: it cannot be reached yet. */
  function blocked(c: AppConnection): boolean {
    const target = readTarget(c.url)?.target
    const ip = target && parseIp(target.host)
    if (!target || !ip || isPublicIp(ip)) return false
    return !aina.addresses.all().some((a) => a.automation && opens(a, target, target.host))
  }

  /** The declaration this person was shown, which may be the live version's or the newest one's. */
  function declaredAs(h: Handle, nodeId: NodeId, name: string, detail: string): AppConnection {
    const { live, newest } = deps.apps.connections(h, nodeId)
    const found = [connectionOf(newest, name), connectionOf(live, name)].find(
      (c) => c && connectionDetail(c) === detail,
    )
    return found ?? fail.notAllowed(text.appConnections.changed)
  }

  /**
   * Keys that are still kept for connections as they are no longer declared. Declared again, one would count
   * again, so whoever pasted it can always see it and take it back. The live version may still use a key that
   * the newest one does not ask for: taking that one back stops it.
   */
  function keptFrom(nodeId: NodeId, person: UserId, manages: boolean, live?: Connections, newest?: Connections) {
    const declared = (name: string) => connectionOf(newest, name) ?? connectionOf(live, name)
    const liveUses = (name: string, holder: KeyHolder): boolean => {
      const c = connectionOf(live, name)
      if (c?.key?.of !== (holder === 'project' ? 'project' : 'each') || !aina.appReach.isOpen(nodeId, c.url))
        return false
      const state = stateOf(nodeId, name, holder, c)
      return state === 'set' || state === 'read_only'
    }
    const mine = aina.appKeys.held(nodeId, person).filter((k) => declared(k.connection)?.key?.of !== 'each')
    const shared = manages ? aina.appKeys.held(nodeId, 'project') : []
    return [
      ...mine.map((k) => ({
        ...{ kept: 'mine' as const, name: k.connection, url: k.url },
        liveUses: liveUses(k.connection, person),
      })),
      ...shared
        .filter((k) => declared(k.connection)?.key?.of !== 'project')
        .map((k) => ({
          ...{ kept: 'shared' as const, name: k.connection, url: k.url },
          liveUses: liveUses(k.connection, 'project'),
        })),
    ]
  }

  function list(h: Handle, nodeId: NodeId) {
    const person = humanOf(h)
    const manages = person === h.project.owner
    const { live, newest } = deps.apps.connections(h, nodeId)
    const decided = new Map(aina.appReach.list(nodeId).map((r) => [r.address, r.open]))
    /** `new`: nobody decided. Going live opens it, unless it was live before and never agreed to. */
    const reachOf = (url: string) => {
      if (aina.appReach.isOpen(nodeId, url)) return 'open' as const
      return decided.has(url) ? ('closed' as const) : ('new' as const)
    }
    const names = [...new Set([...Object.keys(newest ?? {}), ...Object.keys(live ?? {})])].sort()
    return {
      manages,
      kept: keptFrom(nodeId, person, manages, live, newest),
      connections: names.flatMap((name) => {
        const now = connectionOf(live, name)
        const c = connectionOf(newest, name) ?? now
        if (!c) return []
        const detail = connectionDetail(c)
        const state = c.key && stateOf(nodeId, name, c.key.of === 'each' ? person : 'project', c)
        return [
          {
            name,
            url: c.url,
            write: c.write,
            key: c.key,
            detail,
            reach: reachOf(c.url),
            /** What the live version still does, when the newest one declares something else. */
            live:
              now && connectionDetail(now) !== detail
                ? { url: now.url, write: now.write, reach: reachOf(now.url) }
                : null,
            yourKey: c.key?.of === 'each' ? state : null,
            sharedKey: c.key?.of === 'project' ? state : null,
            /** The address a stale key was pasted for. It is sent nowhere else. */
            keyWasFor:
              c.key && state === 'stale'
                ? (aina.appKeys.get(nodeId, name, c.key.of === 'each' ? person : 'project')?.url ?? null)
                : null,
            /** An address inside the network that no admin opened: it cannot be reached yet. */
            blocked: blocked(c),
          },
        ]
      }),
    }
  }

  return {
    send,
    list,

    /**
     * Pasting a key is agreeing that this app uses it at the address on the screen, so an owner who does opens
     * that address too. Others paste only where it is open. `write`: whether the app may change things with it.
     */
    setKey(
      h: Handle,
      meta: WriteMeta,
      input: { nodeId: NodeId; name: string; detail: string; value: string; write: boolean },
    ) {
      const person = humanOf(h)
      const { nodeId, name, detail } = input
      const c = declaredAs(h, nodeId, name, detail)
      if (!c.key) return fail.notAllowed(text.appConnections.changed)
      const holder: KeyHolder = c.key.of === 'project' ? 'project' : person
      if (holder === 'project') ownerOf(h)
      const isOpen = aina.appReach.isOpen(nodeId, c.url)
      if (!isOpen && person !== h.project.owner) fail.notAllowed(text.appConnections.failed.not_agreed)
      if (input.write && !c.write) fail.notAllowed(text.appConnections.changed)
      const value = input.value.trim()
      const { minKeyChars, maxKeyChars } = connectionPolicy
      if (value.length < minKeyChars || value.length > maxKeyChars || !/^[\x20-\x7e]+$/.test(value)) {
        fail.invalid([{ path: 'value', message: text.appConnections.badKey }])
      }
      const at = deps.now().toISOString()
      aina.appKeys.save({
        nodeId,
        projectId: h.project.id,
        connection: name,
        holder,
        url: c.url,
        header: c.key.header,
        prefix: c.key.prefix,
        declaredWrite: c.write,
        write: input.write,
        sealed: vault.seal(place(nodeId, name, holder, c), value),
        updatedBy: person,
        updatedAt: at,
      })
      if (!isOpen) {
        const what = {
          node: nodeId,
          title: h.view().node(nodeId).title,
          opened: [c.url],
          closed: [],
          how: 'chosen',
        } as const
        // The record says that the address was opened, and nothing of a key.
        recordReach(deps, h.project.id, { ...meta, action: 'apps.set_reach' }, what, () =>
          aina.appReach.set({ nodeId, projectId: h.project.id, address: c.url, open: true, at }),
        )
      }
      return list(h, nodeId)
    },

    removeKey(h: Handle, nodeId: NodeId, name: string, whose: 'mine' | 'shared') {
      const person = whose === 'shared' ? ownerOf(h) : humanOf(h)
      const holder: KeyHolder = whose === 'shared' ? 'project' : person
      deps.apps.connections(h, nodeId)
      aina.appKeys.remove(nodeId, name, holder)
      return list(h, nodeId)
    },

    /** After the project was deleted: its keys went with it, and what is out with one ends here. */
    forget(id: ProjectId): void {
      for (const { project, stop } of sending) if (project === id) stop.abort()
    },
  }
}
export type AppConnectionsService = ReturnType<typeof createAppConnections>

/** `body`, telling `done` once when it has been read to the end, failed or was given up. */
function ending(body: ReadableStream<Uint8Array>, done: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const next = await reader.read().catch((e) => {
        done()
        throw e
      })
      if (!next.done) return c.enqueue(next.value)
      done()
      c.close()
    },
    cancel(why) {
      done()
      return reader.cancel(why)
    },
  })
}
