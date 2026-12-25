/**
 * The services an app's server side may have aina call, with a key or an item that only aina ever holds
 * (docs/decisions/28, 65). The program names a connection from its aina.json and a path; aina decides here
 * whether that may go, adds the key or the fields on the way out and takes what is hidden out of what comes back.
 *
 * Neither the app's pages, its program, an agent nor another member can read a key or a password back: it
 * leaves this file only for the wire.
 */
import type { IncomingHttpHeaders } from 'node:http'
import type { Apps } from '../apps/service'
import { type EnvAnswer, type EnvCall, type HeaderList, readStandIns, type UnitKey } from '../backend/contract'
import type { WriteMeta } from '../changes/committer'
import type { AppManifest } from '../core/apps'
import {
  type AppConnection,
  type Connections,
  connectionDetail,
  connectionOf,
  loginFieldsOf,
} from '../core/connections'
import { fail } from '../core/errors'
import { isHeaderName, overridesMethod, reservedHeader } from '../core/headers'
import type { NodeId, ProjectId, SecretId, UserId } from '../core/ids'
import { isPublicIp, parseIp } from '../core/ip'
import { appsRun } from '../core/lifecycle'
import { opens } from '../core/reach'
import { fieldNamed, type SecretField } from '../core/secret-fields'
import { whileAllowed } from '../core/streams'
import { text } from '../core/text'
import type { Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { AppKey, KeyHolder } from '../store/app-keys'
import type { AppLogin } from '../store/app-logins'
import type { ProjectStores } from '../store/project-store'
import type { ItemRow } from '../store/secrets'
import type { Vault } from '../store/vault'
import { recordReach } from './app-reach'
import type { FaceBook } from './faces'
import { createMask } from './mask'
import { type Outbound, readTarget, type Streamed } from './outbound'
import type { Secrets } from './secrets'
import { readSignIn } from './sign-in'

export type ConnectCaller = {
  readonly projectId: ProjectId
  readonly app: NodeId
  /** What the app is called, for whoever looks up what used their item. */
  readonly title: string
  /** Whose process this is. null: a schedule, a webhook or a visitor, which may use what is the `project`'s only. */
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

/**
 * Of an answer's headers, those the program is given. Whatever signs someone in is not, but for the cookies a
 * connection with an item is there to get.
 */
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

/** What goes along with a request that may go now. */
type Ready =
  | { readonly kind: 'open' }
  | { readonly kind: 'key'; readonly header: string; readonly prefix: string; readonly value: string }
  /** `fields`: those the connection declares, by the names it gives them. `own`: all the item has. */
  | {
      readonly kind: 'login'
      readonly row: ItemRow
      readonly fields: ReadonlyMap<string, SecretField>
      readonly own: readonly SecretField[]
    }
/** Finds in an answer what may not come back with it. */
const maskOf = (r: Ready) => {
  if (r.kind === 'key') return createMask(r.prefix, r.value)
  // Also what this app did not ask for: the site may know it, and show it. What is text is not taken out: it is
  // often the very data an app is after.
  const hidden = r.kind === 'login' ? r.own.filter((f) => f.kind === 'hidden') : []
  return hidden.length ? createMask('', ...hidden.map((f) => f.value)) : null
}
type Refused = keyof typeof text.appConnections.failed

export type KeyState = 'none' | 'set' | 'read_only' | 'stale'
export type LoginState = Exclude<KeyState, 'read_only'>

export function createAppConnections(deps: {
  aina: AinaDb
  stores: ProjectStores
  vault: Vault
  outbound: Outbound
  apps: Apps['project']
  secrets: Pick<Secrets, 'open' | 'covers' | 'noteSent' | 'openTo'>
  faces: FaceBook
  now: () => Date
  log?: (message: string) => void
}) {
  const { aina, vault, outbound, secrets } = deps
  const place = (app: NodeId, name: string, holder: KeyHolder, c: AppConnection) =>
    JSON.stringify(['app_key', app, name, holder, c.url, c.key?.header])

  /** What is on its way out or coming back, to end when its project is deleted. */
  const sending = new Set<{ readonly project: ProjectId; readonly stop: AbortController }>()

  /** Whether a key was pasted for this connection just as it is declared: anything else, and it is pasted again. */
  const pastedFor = (key: AppKey, c: AppConnection) =>
    key.url === c.url && key.header === c.key?.header && key.prefix === c.key.prefix && key.declaredWrite === c.write

  /** Whether an item is one that a connection held by `holder` may be given: the project's, or that person's. */
  function theirs({ owner }: ItemRow, project: { id: ProjectId; owner: UserId }, holder: KeyHolder) {
    if ('project' in owner) return holder === 'project' && owner.project === project.id
    return owner.user === (holder === 'project' ? project.owner : holder) && aina.user(owner.user)?.disabled === false
  }

  /** Whether an item may go to this address. One without a list of sites goes wherever it is chosen for. */
  function coversUrl(row: ItemRow, url: string): boolean {
    const target = readTarget(url)?.target
    return target !== undefined && (!row.sites || secrets.covers(row)(target))
  }

  /**
   * Whether this item may be used on a connection held by `holder`: one that is theirs, for that address. One
   * without a list of sites is also for whoever filled in what is hidden in it to choose.
   */
  function usable(row: ItemRow, project: { id: ProjectId; owner: UserId }, holder: KeyHolder, c: AppConnection) {
    return coversUrl(row, c.url) && theirs(row, project, holder)
  }

  /** Of what a connection asks for, what an item has not. null: the master key no longer opens it. */
  function fieldsFor(row: ItemRow, c: AppConnection) {
    const own = secrets.open(row)
    if (!own) return null
    const found = loginFieldsOf(c).map((name) => [name, fieldNamed(own, name)] as const)
    return {
      own,
      missing: found.flatMap(([name, f]) => (f ? [] : [name])),
      fields: new Map(found.flatMap(([name, f]) => (f ? [[name, f] as const] : []))),
    }
  }
  const sameFields = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((name) => b.includes(name))

  /** The item that was chosen, when all that was agreed to with it still holds. */
  function chosenLogin(choice: AppLogin | null, c: AppConnection): Extract<Ready, { kind: 'login' }> | null {
    const project = choice && aina.project(choice.projectId)
    const row = choice && aina.secrets.get(choice.secretId)
    if (!project || !row || row.kind === 'key' || choice.url !== c.url) return null
    if (!sameFields(choice.fields, loginFieldsOf(c)) || !usable(row, project, choice.holder, c)) return null
    // Whoever may change the item but did not fill it in could otherwise have it sent wherever they like.
    if (row.sites === null && row.filledBy !== choice.updatedBy) return null
    const has = fieldsFor(row, c)
    return has && !has.missing.length ? { kind: 'login', row, fields: has.fields, own: has.own } : null
  }

  /** What goes along, when this may go now, or why it may not. */
  function ready(caller: ConnectCaller, name: string, c: AppConnection, reads: boolean): Ready | Refused {
    const { app, projectId, person } = caller
    const project = aina.project(projectId)
    if (!project || !appsRun(project.lifecycle)) return 'not_connected'
    if (!aina.appReach.isOpen(app, c.url)) return 'not_agreed'
    if (person !== null) {
      const user = aina.user(person)
      if (!user || user.disabled) return 'not_connected'
      if (project.owner !== person && aina.grant(person, projectId) === null) return 'not_connected'
    }
    const of = c.login ?? c.key?.of
    if (!of) return { kind: 'open' }
    const holder: KeyHolder | null = of === 'project' ? 'project' : person
    if (holder === null) return 'not_connected'
    if (!c.key) {
      const choice = aina.appLogins.get(app, name, holder)
      return (choice?.projectId === projectId && chosenLogin(choice, c)) || 'not_connected'
    }
    const key = aina.appKeys.get(app, name, holder)
    if (!key || key.projectId !== projectId || !pastedFor(key, c)) return 'not_connected'
    // Whoever pasted it lets the app read with it and nothing else.
    if (!reads && !key.write) return 'read_only_key'
    const value = vault.open(place(app, name, holder, c), key.sealed)
    return value === null ? 'not_connected' : { kind: 'key', header: c.key.header, prefix: c.key.prefix, value }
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
    const standIns = call.standIns ? readStandIns(call.standIns) : null
    const signIn = readSignIn(standIns, { ...call, body }, headers['content-type'])
    if ((call.standIns && !standIns) || signIn === 'misplaced' || (signIn && !c.login)) return failed('bad_request')
    if (signIn?.fields.some((name) => !loginFieldsOf(c).includes(name))) return failed('field_not_declared')

    const may = () => ready(caller, call.connection, c, reads)
    const now = may()
    if (typeof now === 'string') return failed(now)
    const fixed = readTarget(c.url)?.target
    const mask = maskOf(now)
    const filled =
      signIn && now.kind === 'login'
        ? signIn.fill((name) => now.fields.get(name)?.value ?? '', connectionPolicy.bodyBytes)
        : body
    if (signIn && !filled) return failed('bad_request')
    const noteUse = (result: Streamed) => {
      if (!signIn || now.kind !== 'login') return
      const names = signIn.fields.map((name) => now.fields.get(name)?.name ?? name)
      secrets.noteSent(now.row, { kind: 'app', name: caller.title }, { method, url }, names, result)
    }

    const out = { project: caller.projectId, stop: new AbortController() }
    sending.add(out)
    const done = () => sending.delete(out)
    let sent: Streamed
    try {
      sent = await outbound.stream({
        method,
        url,
        headers,
        body: filled,
        secret:
          now.kind === 'key'
            ? {
                header: now.header,
                value: `${now.prefix}${now.value}`,
                covers: (t) => t.host === fixed?.host && t.port === fixed.port,
              }
            : null,
        signsIn: now.kind === 'login',
        mayGo: (to) => to.origin === c.url,
        stop: AbortSignal.any([signal, out.stop.signal]),
      })
    } catch (e) {
      done()
      // Only its name: what an error says may quote what was being sent.
      noteUse({ ok: false, problem: 'broken', reached: true })
      deps.log?.(`app connection failed: ${e instanceof Error ? e.name : 'unknown'}`)
      return failed('broken')
    }
    noteUse(sent)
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

    const hide = (v: string) => (mask ? mask.starred(v) : v)
    const shown = [
      ...answerHeaders(sent.headers, hide),
      // Each by itself: a cookie's date has a comma in it.
      ...(now.kind === 'login' ? (sent.headers['set-cookie'] ?? []) : []).map((v) => ['set-cookie', hide(v)] as const),
    ]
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

  function loginStateOf(app: NodeId, name: string, holder: KeyHolder, c: AppConnection): LoginState {
    const choice = aina.appLogins.get(app, name, holder)
    if (!choice) return 'none'
    return chosenLogin(choice, c) ? 'set' : 'stale'
  }

  /** The items `person` may choose for a connection held by `holder`: theirs, and those of a project they own. */
  function choicesFor(h: Handle, person: UserId, holder: KeyHolder, c: AppConnection): ItemRow[] {
    if (holder === 'project' && person !== h.project.owner) return []
    const rows = [
      ...(holder === 'project' ? aina.secrets.of({ project: h.project.id }) : []),
      ...aina.secrets.of({ user: person }),
    ]
    return rows.flatMap((s) =>
      s.kind !== 'key' && (s.sites || s.filledBy === person) && usable(s, h.project, holder, c) ? [s] : [],
    )
  }

  const usernameOf = (own: readonly SecretField[] | undefined) =>
    own?.find((f) => f.role === 'username' && f.kind === 'text')?.value ?? null
  const about = (s: ItemRow) => ({
    ...{ id: s.id, kind: s.kind, name: s.name, sites: s.sites },
    in: 'project' in s.owner ? ('project' as const) : ('mine' as const),
  })

  /** Whether whoever decides for `holder` could ever choose this item, whatever it still lacks. */
  const offerable = (row: ItemRow, project: { id: ProjectId; owner: UserId }, holder: KeyHolder, decider: UserId) =>
    theirs(row, project, holder) && (row.sites !== null || row.filledBy === decider)

  /** What an offerable item still lacks for this connection, and its username. null: it cannot be read. */
  function fitOf(row: ItemRow, c: AppConnection) {
    const has = fieldsFor(row, c)
    if (!has) return null
    const site = coversUrl(row, c.url) ? null : new URL(c.url).host
    const lacks = site === null && !has.missing.length ? null : { site, fields: has.missing }
    return { username: usernameOf(has.own), lacks }
  }

  /** What an agent suggested, for the one who decides, while everything it was suggested for still holds. */
  function suggested(h: Handle, nodeId: NodeId, holder: KeyHolder, name: string, c: AppConnection) {
    const person = humanOf(h)
    const decider = holder === 'project' ? h.project.owner : holder
    if (person !== decider) return null
    const s = aina.appLogins.suggestion(nodeId, name, holder)
    if (!s || s.projectId !== h.project.id || s.url !== c.url || !sameFields(s.fields, loginFieldsOf(c))) return null
    const agent = aina.agent(s.agentId)
    const row = aina.secrets.get(s.secretId)
    if (!agent || agent.revoked || !row?.agents || row.kind === 'key') return null
    const fit = offerable(row, h.project, holder, decider) ? fitOf(row, c) : null
    const by = fit && deps.faces.of(h.session).agent(s.agentId)
    return fit && by ? { item: { ...about(row), username: fit.username }, by, note: s.note, lacks: fit.lacks } : null
  }

  /** What an agent may do about a login: say which item it thinks it is. Nothing is bound, nothing is shown. */
  function suggest(h: Handle, input: { nodeId: NodeId; name: string; secretId: SecretId; note: string }) {
    const { actor } = h.session
    if (actor.kind !== 'agent') return fail.notFound()
    const { nodeId, name, secretId, note } = input
    const { live, newest } = deps.apps.connections(h, nodeId)
    const c = connectionOf(newest, name) ?? connectionOf(live, name)
    if (!c?.login) return fail.notAllowed(text.appConnections.noLogin(name))
    const holder: KeyHolder = c.login === 'project' ? 'project' : actor.owner
    const decider = holder === 'project' ? h.project.owner : holder
    const { row } = secrets.openTo(h.session, secretId)
    if (row.kind === 'key' || !offerable(row, h.project, holder, decider)) return fail.notFound()
    if (loginStateOf(nodeId, name, holder, c) === 'set') {
      return { bound: true, ready: true, lacks: null, message: text.appConnections.suggestion.bound }
    }
    const fit = fitOf(row, c) ?? fail.notAllowed(text.appConnections.unreadableLogin)
    aina.appLogins.suggest({
      ...{ nodeId, projectId: h.project.id, connection: name, holder, url: c.url, fields: loginFieldsOf(c) },
      ...{ secretId: row.id, agentId: actor.agentId, note, at: deps.now().toISOString() },
    })
    const { lacks } = fit
    const said = text.appConnections.suggestion
    return { bound: false, ready: lacks === null, lacks, message: lacks ? said.lacking(lacks) : said.waiting }
  }

  /** What the screen says of the item of a connection. Which one it is, only to whoever chooses it. */
  function loginShown(h: Handle, nodeId: NodeId, person: UserId, name: string, c: AppConnection) {
    if (!c.login) return null
    const holder: KeyHolder = c.login === 'project' ? 'project' : person
    const state = loginStateOf(nodeId, name, holder, c)
    const chooses = holder === person || person === h.project.owner
    const choice = chooses ? aina.appLogins.get(nodeId, name, holder) : null
    return {
      of: c.login,
      /** What the app asks for and may send. Nothing else of the item goes to it. */
      fields: loginFieldsOf(c),
      state,
      chosen: choice?.secretId ?? null,
      /** The address the one that no longer counts was chosen for. It is sent nowhere else. */
      wasFor: state === 'stale' ? (choice?.url ?? null) : null,
      /** What an agent thinks it should be, while nothing is. Only for whoever decides. */
      suggested: state === 'set' ? null : suggested(h, nodeId, holder, name, c),
      choices: (chooses ? choicesFor(h, person, holder, c) : []).map((s) => {
        const has = fieldsFor(s, c)
        return {
          ...about(s),
          /** To tell two of them apart. */
          username: usernameOf(has?.own),
          /** What it lacks, to be filled in first. null: the master key no longer opens it, so all of it is. */
          missing: has?.missing ?? null,
        }
      }),
    }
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
   * Keys and items that are still kept for connections as they are no longer declared. Declared again, one
   * would count again, so whoever gave it can always see it and take it back. The live version may still use
   * one that the newest does not ask for: taking that one back stops it.
   */
  function keptFrom(nodeId: NodeId, person: UserId, manages: boolean, live?: Connections, newest?: Connections) {
    const declared = (name: string) => connectionOf(newest, name) ?? connectionOf(live, name)
    const declaredFor = { key: (c: AppConnection) => c.key?.of, login: (c: AppConnection) => c.login }
    const states = { key: stateOf, login: loginStateOf }
    const liveUses = (what: 'key' | 'login', name: string, holder: KeyHolder): boolean => {
      const c = connectionOf(live, name)
      if (!c || declaredFor[what](c) !== (holder === 'project' ? 'project' : 'each')) return false
      const state = states[what](nodeId, name, holder, c)
      return aina.appReach.isOpen(nodeId, c.url) && (state === 'set' || state === 'read_only')
    }
    const held = { key: aina.appKeys.held, login: aina.appLogins.held }
    const keptBy = (what: 'key' | 'login', holder: KeyHolder) =>
      held[what](nodeId, holder)
        .filter(({ connection }) => {
          const c = declared(connection)
          return !c || declaredFor[what](c) !== (holder === 'project' ? 'project' : 'each')
        })
        .map(({ connection, url }) => ({
          ...{ kept: holder === 'project' ? ('shared' as const) : ('mine' as const), what, name: connection, url },
          liveUses: liveUses(what, connection, holder),
        }))
    return (manages ? [person, 'project' as const] : [person]).flatMap((holder) => [
      ...keptBy('key', holder),
      ...keptBy('login', holder),
    ])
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
            login: loginShown(h, nodeId, person, name, c),
            /** An address inside the network that no admin opened: it cannot be reached yet. */
            blocked: blocked(c),
          },
        ]
      }),
    }
  }

  /** Pasting a key, or choosing an item, opens the address too. */
  function openTo(h: Handle, meta: WriteMeta, nodeId: NodeId, c: AppConnection): void {
    const title = h.view().node(nodeId).title
    const what = { node: nodeId, title, opened: [c.url], closed: [], how: 'chosen' } as const
    // The record says that the address was opened, and nothing of a key or an item.
    recordReach(deps, h.project.id, { ...meta, action: 'apps.set_reach' }, what, () =>
      aina.appReach.set({ nodeId, projectId: h.project.id, address: c.url, open: true, at: deps.now().toISOString() }),
    )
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
      if (!isOpen) openTo(h, meta, nodeId, c)
      return list(h, nodeId)
    },

    /** Choosing an item is agreeing that this app sends those fields of it at the address on the screen. As `setKey`. */
    setLogin(h: Handle, meta: WriteMeta, input: { nodeId: NodeId; name: string; detail: string; secretId: SecretId }) {
      const person = humanOf(h)
      const { nodeId, name, detail, secretId } = input
      const c = declaredAs(h, nodeId, name, detail)
      if (!c.login) return fail.notAllowed(text.appConnections.changed)
      const holder: KeyHolder = c.login === 'project' ? 'project' : person
      if (holder === 'project') ownerOf(h)
      const isOpen = aina.appReach.isOpen(nodeId, c.url)
      if (!isOpen && person !== h.project.owner) fail.notAllowed(text.appConnections.failed.not_agreed)
      const row = choicesFor(h, person, holder, c).find((s) => s.id === secretId) ?? fail.notFound()
      const has = fieldsFor(row, c) ?? fail.notAllowed(text.appConnections.unreadableLogin)
      if (has.missing.length) fail.notAllowed(text.appConnections.missingFields(has.missing))
      aina.appLogins.save({
        ...{ nodeId, projectId: h.project.id, connection: name, holder, url: c.url, secretId: row.id },
        fields: loginFieldsOf(c),
        ...{ updatedBy: person, updatedAt: deps.now().toISOString() },
      })
      aina.appLogins.unsuggest(nodeId, name, holder)
      if (!isOpen) openTo(h, meta, nodeId, c)
      return list(h, nodeId)
    },

    suggest,

    removeLogin(h: Handle, nodeId: NodeId, name: string, whose: 'mine' | 'shared') {
      const person = whose === 'shared' ? ownerOf(h) : humanOf(h)
      deps.apps.connections(h, nodeId)
      aina.appLogins.remove(nodeId, name, whose === 'shared' ? 'project' : person)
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
