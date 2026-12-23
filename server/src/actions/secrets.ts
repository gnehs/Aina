/**
 * Other services' keys that people hand to aina. There is one way to use one: aina sends the request
 * itself, to the sites the key's owner named, in the header they named. Agents and members see a name;
 * the value leaves this file only for the wire, and what comes back has it taken out.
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
import type { SecretOwner, SecretRow, SecretUse } from '../store/secrets'
import type { Vault } from '../store/vault'
import { createMask } from './mask'
import { type Outbound, type OutRequest, readTarget, type Sent } from './outbound'
import { eventRecord } from './services'
import { createWindow } from './window'

export const secretPolicy = {
  perOwner: 100,
  minChars: 8,
  maxChars: 8_000,
  maxSites: 20,
  sendsPerMinute: 60,
  /** What one answer gives an agent, in characters. */
  answerChars: 60_000,
} as const

export type SecretInput = {
  readonly secretId?: SecretId | undefined
  readonly name: string
  readonly sites: readonly string[]
  readonly header: string
  readonly prefix: string
  /** Left out: the one already there stays, as long as where it goes stays too. */
  readonly value?: string | undefined
}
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
  const sends = createWindow(secretPolicy.sendsPerMinute, 60_000)

  /** What is out with a secret of a project. */
  const sending = new Set<{ readonly project: ProjectId; readonly stop: AbortController }>()

  const covers = (s: SecretRow) => (target: Target) => s.sites.some((site) => siteCovers(site, target))

  /** Ready for the wire, or null when the master key no longer opens it. */
  function forSending(s: SecretRow): Pick<OutRequest, 'secret' | 'mask'> | null {
    const value = vault.open(place(s.id), s.sealed)
    if (value === null) return null
    return {
      secret: { header: s.header, value: `${s.prefix}${value}`, covers: covers(s) },
      mask: createMask(s.prefix, value),
    }
  }
  const noteUse = (s: SecretRow, by: SecretUse['by'], method: string, url: string, sent: Sent) =>
    aina.secrets.noteUse(s.id, {
      at: deps.now().toISOString(),
      by,
      method,
      host: sent.host ?? readTarget(url)?.target.host ?? '',
      result: sent.ok ? String(sent.status) : sent.problem,
    })

  const readable = (s: SecretRow) => vault.open(place(s.id), s.sealed) !== null
  const about = (s: SecretRow) => ({ id: s.id, name: s.name, sites: s.sites, header: s.header })
  /** For whoever may change it. The value is not here: nobody gets it back. */
  const full = (s: SecretRow) => ({
    ...about(s),
    prefix: s.prefix,
    updatedAt: s.updatedAt,
    readable: readable(s),
    uses: aina.secrets.uses(s.id),
  })

  function save(owner: SecretOwner, session: Session, input: SecretInput): SecretRow {
    const { actor } = session
    if (actor.kind !== 'human') return fail.notFound()
    const own = aina.secrets.of(owner)
    const before = input.secretId ? (own.find((s) => s.id === input.secretId) ?? fail.notFound()) : null
    const { problems } = text.secrets
    const wrong = (path: string, message: string) => fail.invalid([{ path, message }])
    if (!before && own.length >= secretPolicy.perOwner) fail.notAllowed(problems.tooMany(secretPolicy.perOwner))
    if (own.some((s) => s.name === input.name && s.id !== before?.id)) wrong('name', problems.nameTaken)
    if (!isHeaderName(input.header) || reservedHeader(input.header)) wrong('header', problems.header)
    const sites = [...new Set(input.sites.map((s) => readDestination(s) ?? wrong('sites', problems.site(s))))].sort()
    if (!sites.length) wrong('sites', problems.noSite)
    // Whoever takes a project over must not be able to have its old keys sent to themselves.
    const sameWay =
      before?.header === input.header && before.prefix === input.prefix && before.sites.join() === sites.join()
    const value = input.value?.trim()
    if (!value && (!before || !sameWay)) wrong('value', before ? problems.valueAgain : problems.value)
    if (value && (value.length < secretPolicy.minChars || !/^[\x20-\x7e]+$/.test(value))) wrong('value', problems.value)
    const id = before?.id ?? newId.secret()
    const row: SecretRow = {
      id,
      owner,
      name: input.name,
      sites,
      header: input.header,
      prefix: input.prefix,
      sealed: value || !before ? vault.seal(place(id), value ?? '') : before.sealed,
      updatedBy: actor.userId,
      updatedAt: deps.now().toISOString(),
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
        names: rows.map((s) => ({ id: s.id, name: s.name })),
        secrets: manages ? rows.map(full) : [],
        usable: atLeast(h.role, 'develop') ? rows.map((s) => ({ ...about(s), readable: readable(s) })) : [],
      }
    },
    save(h: Handle<'write', 'owner'>, meta: WriteMeta, input: SecretInput) {
      const detail = { change: 'secret', name: input.name, did: input.secretId ? 'changed' : 'created' } as const
      return { id: logged(h, meta, detail, () => save({ project: h.project.id }, h.session, input)).id }
    },
    remove(h: Handle<'manage', 'owner'>, meta: WriteMeta, id: SecretId) {
      const row = aina.secrets.of({ project: h.project.id }).find((s) => s.id === id) ?? fail.notFound()
      logged(h, meta, { change: 'secret', name: row.name, did: 'deleted' }, () => aina.secrets.remove(id))
      return {}
    },
  }

  /** The secret, if this agent may have it sent right now. */
  function forAgent(session: Session, id: SecretId): { readonly row: SecretRow; readonly agent: AgentFacts } {
    const { actor } = session
    const agent = actor.kind === 'agent' ? aina.agent(actor.agentId) : null
    if (actor.kind !== 'agent' || !agent) return fail.notFound()
    const row = aina.secrets.get(id) ?? fail.notFound()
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

    /** What an agent can name in send_request: its person's own, and those of the projects it develops in. */
    forAgent(session: Session) {
      const { actor } = session
      if (actor.kind !== 'agent') return fail.notFound()
      const personal = actor.tokenProjects === 'all' ? aina.secrets.of({ user: actor.owner }) : []
      const projects = gate.readable(session).filter((h) => atLeast(h.role, 'develop'))
      return {
        secrets: [
          ...personal.map((s) => ({ ...about(s), project: null })),
          ...projects.flatMap((h) =>
            aina.secrets
              .of({ project: h.project.id })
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

  return { project, account, forSending, noteUse, covers, forget }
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
