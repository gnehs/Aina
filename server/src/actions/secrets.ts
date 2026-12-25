/**
 * The password manager: other services' keys and logins that people hand to aina. There is one way to use
 * one: aina sends the request itself, to the sites its owner named. A key goes in the header they named, for
 * agents and automations. A login goes in the body of what an app's server side sends (app-connections.ts),
 * and agents and automations do not learn that there is one. Neither value leaves aina but for the wire, and
 * what comes back has it taken out.
 */
import type { WriteMeta } from '../changes/committer'
import { atLeast } from '../core/access'
import type { Session } from '../core/actor'
import type { SendProblem } from '../core/automation'
import type { ChangeDetail } from '../core/change'
import { Abort, fail } from '../core/errors'
import { isHeaderName, reservedHeader } from '../core/headers'
import { newId, type ProjectId, type SecretId } from '../core/ids'
import { readDestination, siteCovers, type Target } from '../core/reach'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import type { AgentFacts, AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import type { KeyRow, LoginRow, SecretOwner, SecretRow, SecretUse } from '../store/secrets'
import type { Vault } from '../store/vault'
import { createMask } from './mask'
import { type Outbound, type OutRequest, readTarget, type Sent, type Streamed } from './outbound'
import { eventRecord } from './services'
import { createWindow } from './window'

export const secretPolicy = {
  perOwner: 100,
  minChars: 8,
  maxChars: 8_000,
  /** Shorter, a password could not be told from other text in an answer (mask.ts). */
  minPasswordChars: 6,
  maxPasswordChars: 1_000,
  maxUsernameChars: 300,
  maxSites: 20,
  sendsPerMinute: 60,
  /** What one answer gives an agent, in characters. */
  answerChars: 60_000,
} as const

type About = { readonly secretId?: SecretId | undefined; readonly name: string; readonly sites: readonly string[] }
/** `value` or `password` left out: the one already there stays, as long as where it goes stays too. */
export type SecretInput = About &
  (
    | {
        readonly kind: 'key'
        readonly header: string
        readonly prefix: string
        readonly value?: string | undefined
      }
    | { readonly kind: 'login'; readonly username: string; readonly password?: string | undefined }
  )
export type Login = { readonly username: string; readonly password: string }
export type SendInput = {
  readonly secretId: SecretId
  readonly method: string
  readonly url: string
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly body?: string | undefined
}

/** Headers a caller writes for a request aina sends. Logins are what secrets are for. */
export function checkHeaders(headers: Readonly<Record<string, string>>, path: string, taken: string | null): void {
  for (const [name, value] of Object.entries(headers)) {
    const at = `${path}.${name}`
    if (!isHeaderName(name) || reservedHeader(name) || !/^[\x20-\x7e]{0,2000}$/.test(value)) {
      fail.invalid([{ path: at, message: text.secrets.problems.header }])
    }
    if (/^(authorization|cookie)$/i.test(name) || name.toLowerCase() === taken?.toLowerCase()) {
      fail.invalid([{ path: at, message: text.secrets.problems.loginHeader }])
    }
  }
}

export function createSecrets(deps: {
  aina: AinaDb
  stores: ProjectStores
  gate: Gate
  vault: Vault
  outbound: Outbound
  now: () => Date
}) {
  const { aina, gate, vault } = deps
  const place = (id: SecretId) => `secret:${id}`
  const loginPlace = (id: SecretId) => `login:${id}`
  const sends = createWindow(secretPolicy.sendsPerMinute, 60_000)

  /** What is out with a secret of a project. */
  const sending = new Set<{ readonly project: ProjectId; readonly stop: AbortController }>()

  const covers = (s: SecretRow) => (target: Target) => s.sites.some((site) => siteCovers(site, target))

  /** Ready for the wire, or null when the master key no longer opens it. */
  function forSending(s: KeyRow): Pick<OutRequest, 'secret' | 'mask'> | null {
    const value = vault.open(place(s.id), s.sealed)
    if (value === null) return null
    return {
      secret: { header: s.header, value: `${s.prefix}${value}`, covers: covers(s) },
      mask: createMask(s.prefix, value),
    }
  }
  const noteUse = (s: SecretRow, by: SecretUse['by'], method: string, url: string, sent: Sent | Streamed) =>
    aina.secrets.noteUse(s.id, {
      at: deps.now().toISOString(),
      by,
      method,
      host: ('host' in sent && sent.host) || (readTarget(url)?.target.host ?? ''),
      result: sent.ok ? String(sent.status) : sent.problem,
    })

  /** null when the master key no longer opens it. */
  function openLogin(s: LoginRow): Login | null {
    const sealed = vault.open(loginPlace(s.id), s.sealed)
    if (sealed === null) return null
    const [username, password] = JSON.parse(sealed) as [string, string]
    return { username, password }
  }

  const readable = (s: KeyRow) => vault.open(place(s.id), s.sealed) !== null
  const about = (s: KeyRow) => ({ id: s.id, name: s.name, sites: s.sites, header: s.header })
  /** For whoever may change it. No key and no password is here: nobody gets one back. */
  const full = (s: SecretRow) => {
    const kept = { updatedAt: s.updatedAt, uses: aina.secrets.uses(s.id) }
    if (s.kind === 'key') return { kind: s.kind, ...about(s), prefix: s.prefix, readable: readable(s), ...kept }
    const username = openLogin(s)?.username ?? null
    return { kind: s.kind, id: s.id, name: s.name, sites: s.sites, username, readable: username !== null, ...kept }
  }

  const wrong = (path: string, message: string) => fail.invalid([{ path, message }])
  // Whoever takes a project over must not be able to have its old keys and logins sent to themselves, so
  // where one goes changes only together with what goes.
  const sameSites = (sites: readonly string[], before: SecretRow) => before.sites.join() === sites.join()

  function sealKey(
    id: SecretId,
    input: Extract<SecretInput, { kind: 'key' }>,
    sites: readonly string[],
    before: KeyRow | null,
  ): Pick<KeyRow, 'kind' | 'header' | 'prefix' | 'sealed'> {
    const { problems } = text.secrets
    const { header, prefix } = input
    if (!isHeaderName(header) || reservedHeader(header)) wrong('header', problems.header)
    const kept = before?.header === header && before.prefix === prefix && sameSites(sites, before) ? before : null
    const value = input.value?.trim()
    if (!value) {
      return {
        kind: 'key',
        header,
        prefix,
        sealed: kept?.sealed ?? wrong('value', before ? problems.valueAgain : problems.value),
      }
    }
    if (value.length < secretPolicy.minChars || !/^[\x20-\x7e]+$/.test(value)) wrong('value', problems.value)
    return { kind: 'key', header, prefix, sealed: vault.seal(place(id), value) }
  }

  function sealLogin(
    id: SecretId,
    input: Extract<SecretInput, { kind: 'login' }>,
    sites: readonly string[],
    before: LoginRow | null,
  ): Pick<LoginRow, 'kind' | 'sealed'> {
    const { problems } = text.secrets
    const username = input.username.trim()
    // A line's end would let what is written into a form's part begin another.
    if (!username || /\p{Cc}/u.test(username)) wrong('username', problems.username)
    // Not trimmed: a space may be part of it.
    const { password } = input
    if (password && (password.length < secretPolicy.minPasswordChars || !/^[\x20-\x7e]+$/.test(password))) {
      wrong('password', problems.password(secretPolicy.minPasswordChars))
    }
    const kept = before && sameSites(sites, before) ? openLogin(before)?.password : undefined
    const now = password || kept
    if (!now) {
      return wrong('password', before ? problems.passwordAgain : problems.password(secretPolicy.minPasswordChars))
    }
    return { kind: 'login', sealed: vault.seal(loginPlace(id), JSON.stringify([username, now])) }
  }

  function save(owner: SecretOwner, session: Session, input: SecretInput): SecretRow {
    const { actor } = session
    if (actor.kind !== 'human') return fail.notFound()
    const own = aina.secrets.of(owner)
    const before = input.secretId ? (own.find((s) => s.id === input.secretId) ?? fail.notFound()) : null
    if (before && before.kind !== input.kind) return fail.notFound()
    const { problems } = text.secrets
    if (!before && own.length >= secretPolicy.perOwner) fail.notAllowed(problems.tooMany(secretPolicy.perOwner))
    if (own.some((s) => s.name === input.name && s.id !== before?.id)) wrong('name', problems.nameTaken)
    const sites = [...new Set(input.sites.map((s) => readDestination(s) ?? wrong('sites', problems.site(s))))].sort()
    if (!sites.length) wrong('sites', problems.noSite)
    const id = before?.id ?? newId.secret()
    const row: SecretRow = {
      ...{ id, owner, name: input.name, sites, updatedBy: actor.userId, updatedAt: deps.now().toISOString() },
      ...(input.kind === 'key'
        ? sealKey(id, input, sites, before?.kind === 'key' ? before : null)
        : sealLogin(id, input, sites, before?.kind === 'login' ? before : null)),
    }
    aina.secrets.save(row)
    return row
  }

  const logged = <T>(h: Handle, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T => {
    const value = aina.withEvent(h.project.id, eventRecord(meta, 0, detail), fn)
    deps.stores.drainEvents(h.project.id)
    return value
  }

  const project = {
    /** Everyone sees the names, whoever develops where they go, and the owner everything but the value. */
    list(h: Handle) {
      const rows = aina.secrets.of({ project: h.project.id })
      const manages = h.role === 'owner' && h.session.actor.kind === 'human'
      return {
        manages,
        names: rows.map((s) => ({ kind: s.kind, id: s.id, name: s.name })),
        secrets: manages ? rows.map(full) : [],
        usable: atLeast(h.role, 'develop')
          ? aina.secrets.keys({ project: h.project.id }).map((s) => ({ ...about(s), readable: readable(s) }))
          : [],
      }
    },
    save(h: Handle<'write', 'owner'>, meta: WriteMeta, input: SecretInput) {
      const did = input.secretId ? 'changed' : 'created'
      const detail = { change: 'secret', kind: input.kind, name: input.name, did } as const
      return { id: logged(h, meta, detail, () => save({ project: h.project.id }, h.session, input)).id }
    },
    remove(h: Handle<'manage', 'owner'>, meta: WriteMeta, id: SecretId) {
      const row = aina.secrets.of({ project: h.project.id }).find((s) => s.id === id) ?? fail.notFound()
      const detail = { change: 'secret', kind: row.kind, name: row.name, did: 'deleted' } as const
      logged(h, meta, detail, () => aina.secrets.remove(id))
      return {}
    },
  }

  /** The key, if this agent may have it sent right now. */
  function forAgent(session: Session, id: SecretId): { readonly row: KeyRow; readonly agent: AgentFacts } {
    const { actor } = session
    const agent = actor.kind === 'agent' ? aina.agent(actor.agentId) : null
    if (actor.kind !== 'agent' || !agent) return fail.notFound()
    const row = aina.secrets.key(id) ?? fail.notFound()
    if ('project' in row.owner) {
      const h = gate.open(session, row.owner.project, { mode: 'write', role: 'develop' })
      if (!h.ok) throw new Abort(h.error)
      return { row, agent }
    }
    const person = aina.user(actor.owner)
    const mine = row.owner.user === actor.owner && actor.tokenProjects === 'all'
    return mine && !agent.revoked && person && !person.disabled ? { row, agent } : fail.notFound()
  }

  const humanOf = ({ actor }: Session) => (actor.kind === 'human' ? actor : fail.notFound())

  const account = {
    mine: (session: Session) => ({ secrets: aina.secrets.of({ user: humanOf(session).userId }).map(full) }),
    save: (session: Session, input: SecretInput) => ({
      id: save({ user: humanOf(session).userId }, session, input).id,
    }),
    remove(session: Session, id: SecretId) {
      const own = aina.secrets.of({ user: humanOf(session).userId })
      if (!own.some((s) => s.id === id)) return fail.notFound()
      aina.secrets.remove(id)
      return {}
    },

    /** The keys an agent can name in send_request: its person's own, and those of the projects it develops in. */
    forAgent(session: Session) {
      const { actor } = session
      if (actor.kind !== 'agent') return fail.notFound()
      const personal = actor.tokenProjects === 'all' ? aina.secrets.keys({ user: actor.owner }) : []
      const projects = gate.readable(session).filter((h) => atLeast(h.role, 'develop'))
      return {
        secrets: [
          ...personal.map((s) => ({ ...about(s), project: null })),
          ...projects.flatMap((h) =>
            aina.secrets
              .keys({ project: h.project.id })
              .map((s) => ({ ...about(s), project: { id: h.project.id, name: h.project.name } })),
          ),
        ],
      }
    },

    async send(session: Session, input: SendInput) {
      const { row, agent } = forAgent(session, input.secretId)
      const target = readTarget(input.url)?.target
      if (!target) return fail.invalid([{ path: 'url', message: text.automation.problems.bad_url }])
      if (!covers(row)(target)) fail.notAllowed(text.secrets.problems.notThere(target.host, row.sites))
      checkHeaders(input.headers ?? {}, 'headers', row.header)
      const ready = forSending(row) ?? fail.notAllowed(text.automation.problems.secret_unreadable)
      if (!sends.take(agent.id, deps.now().getTime())) fail.notAllowed(text.secrets.problems.tooOften)
      const stop = new AbortController()
      const out = 'project' in row.owner ? { project: row.owner.project, stop } : null
      if (out) sending.add(out)
      const sent = await deps.outbound
        .send({
          ...ready,
          method: input.method,
          url: input.url,
          headers: withType(input.headers ?? {}, input.body),
          body: input.body === undefined ? null : Buffer.from(input.body),
          mayGo: covers(row),
          follow: true,
          stop: stop.signal,
        })
        .finally(() => out && sending.delete(out))
      noteUse(row, { kind: 'agent', name: agent.name }, input.method, input.url, sent)
      // Whatever was taken away while it was out counts for the answer too.
      forAgent(session, input.secretId)
      if (!sent.ok) return fail.notAllowed(problemText(sent.problem))
      const { status, headers } = sent
      const cut = sent.cut || (sent.text?.length ?? 0) > secretPolicy.answerChars
      const body = sent.text?.slice(0, secretPolicy.answerChars) ?? null
      return { status, headers, body, cut, note: body === null ? text.secrets.notText : cut ? text.secrets.cut : null }
    },
  }

  /** After the project was deleted: its secrets went with it, and what is out with one ends here. */
  function forget(id: ProjectId): void {
    for (const { project, stop } of sending) if (project === id) stop.abort()
  }

  return { project, account, forSending, openLogin, noteUse, covers, forget }
}
export type Secrets = ReturnType<typeof createSecrets>

const problemText = (p: SendProblem) => text.automation.problems[p]

/** A body without a type is JSON when it reads as JSON. */
export function withType(headers: Readonly<Record<string, string>>, body: string | null | undefined) {
  if (body == null || Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) return headers
  let type = 'application/json'
  try {
    JSON.parse(body)
  } catch {
    type = 'text/plain; charset=utf-8'
  }
  return { ...headers, 'content-type': type }
}
