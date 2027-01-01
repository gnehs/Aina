/**
 * The password manager: what people hand to aina to use for them, as items with fields of their own making. What is
 * hidden in one leaves aina in three ways, each decided at that moment. A key goes in a header, for agents and
 * automations. What an app's connection asks for goes in the body of what its server side sends
 * (app-connections.ts). And a field goes into a field of a page, for an agent that works the browser
 * (browser.ts). Nobody gets it back, and whatever comes back has it taken out.
 */
import type { WriteMeta } from '../changes/committer'
import { atLeast } from '../core/access'
import type { Session } from '../core/actor'
import type { SendProblem } from '../core/automation'
import type { ChangeDetail } from '../core/change'
import { Abort, fail } from '../core/errors'
import { isHeaderName, overridesMethod, reservedHeader } from '../core/headers'
import { newId, type ProjectId, type SecretId, type UserId } from '../core/ids'
import {
  type OpenedAddress,
  type Origin,
  opens,
  readDestination,
  readOrigin,
  siteCovers,
  type Target,
} from '../core/reach'
import { fieldNamed, type SecretField, type SecretKind, secretLimits } from '../core/secret-fields'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import type { AgentFacts, AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import type { KeyRow, SecretOwner, SecretRow, SecretUse } from '../store/secrets'
import type { Vault } from '../store/vault'
import { createMask } from './mask'
import { type Outbound, type OutRequest, readTarget, type Sent, type Streamed } from './outbound'
import { createContents, type FieldInput, readFields } from './secret-contents'
import { eventRecord } from './services'
import { createWindow } from './window'

export const secretPolicy = {
  sendsPerMinute: 60,
  /** What one answer gives an agent, in characters. */
  answerChars: 60_000,
} as const

export type SecretInput = {
  readonly secretId?: SecretId | undefined
  readonly kind: SecretKind
  readonly name: string
  /** null: anywhere. Not for a key. */
  readonly sites: readonly string[] | null
  readonly agents: boolean
  readonly fields: readonly FieldInput[]
  /** Of the sites that were agreed to, those that stay. It adds none: only answering an agent that asks does. */
  readonly agreed?: readonly string[] | undefined
  /** Of a key alone. */
  readonly header?: string | undefined
  readonly prefix?: string | undefined
}
/** A new item for each of these projects. They are apart from then on. */
export type NewInProjects = Omit<SecretInput, 'secretId' | 'agreed'> & { readonly projectIds: readonly ProjectId[] }
export type SendInput = {
  readonly secretId: SecretId
  readonly method: string
  readonly url: string
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly body?: string | undefined
}
/** One field on its way into a page. */
export type Filling = { readonly row: SecretRow; readonly field: SecretField; readonly origin: string }
/** What a person is asked before an agent fills in what is hidden in an item on a site that is new to it. */
export type SiteQuestion = {
  readonly secretId: SecretId
  readonly name: string
  readonly origin: string
  /** By name. */
  readonly hidden: readonly string[]
  /** The item as it was when they were asked. */
  readonly savedAt: string
}

/** Headers a caller writes for a request aina sends. Logins are what secrets are for. */
export function checkHeaders(headers: Readonly<Record<string, string>>, path: string, taken: string | null): void {
  for (const [name, value] of Object.entries(headers)) {
    const at = `${path}.${name}`
    if (!isHeaderName(name) || reservedHeader(name) || !/^[\x20-\x7e]{0,2000}$/.test(value)) {
      fail.invalid([{ path: at, message: text.secrets.problems.header }])
    }
    // A server that honours it would do a different method than the one aina used and wrote down.
    if (overridesMethod(name)) {
      fail.invalid([{ path: at, message: text.secrets.problems.methodHeader }])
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
  /** What agents' browsers may reach inside the network. */
  browserOpened: () => readonly OpenedAddress[]
  now: () => Date
}) {
  const { aina, gate } = deps
  const contents = createContents(deps.vault)
  const sends = createWindow(secretPolicy.sendsPerMinute, 60_000)

  /** What is out with a secret of a project. */
  const sending = new Set<{ readonly project: ProjectId; readonly stop: AbortController }>()

  /** Whether an item lists a site that covers this one. One without a list covers none: whoever uses it asks further. */
  const covers = (s: SecretRow) => (target: Target) => s.sites?.some((site) => siteCovers(site, target)) ?? false
  const keyIn = (s: KeyRow): string | null => contents.open(s)?.find((f) => f.role === 'key')?.value ?? null
  const hiddenIn = (fields: readonly SecretField[]) => fields.filter((f) => f.kind === 'hidden')

  /** Ready for the wire, or null when the master key no longer opens it. */
  function forSending(s: KeyRow): Pick<OutRequest, 'secret' | 'mask'> | null {
    const value = keyIn(s)
    if (value === null) return null
    return {
      secret: { header: s.header, value: `${s.prefix}${value}`, covers: covers(s) },
      mask: createMask(s.prefix, value),
    }
  }
  const noteUse = (s: SecretRow, use: Omit<SecretUse, 'at'>) =>
    aina.secrets.noteUse(s.id, { ...use, at: deps.now().toISOString() })
  const noteSent = (
    s: SecretRow,
    by: SecretUse['by'],
    asked: { readonly method: string; readonly url: string },
    fields: readonly string[],
    sent: Sent | Streamed,
  ) =>
    noteUse(s, {
      ...{ by, fields, method: asked.method },
      host: ('host' in sent && sent.host) || (readTarget(asked.url)?.target.host ?? ''),
      result: sent.ok ? String(sent.status) : sent.problem,
    })

  /** For whoever may change it. What is hidden is not here: nobody gets it back. */
  const full = (s: SecretRow, viewer: UserId) => {
    const fields = contents.open(s)
    const { id, kind, name, sites, agents, updatedAt } = s
    return {
      ...{ id, kind, name, sites, agents, updatedAt },
      ...(s.kind === 'key' ? { header: s.header, prefix: s.prefix } : { header: null, prefix: null }),
      /** null: the master key no longer opens it, and it is filled in again. */
      fields:
        fields?.map((f) => ({
          ...{ id: f.id, name: f.name, kind: f.kind, role: f.role },
          value: f.kind === 'text' ? f.value : null,
        })) ?? null,
      agreed: aina.secrets.agreed(id).map(({ origin, by, at }) => ({ origin, at, by: aina.user(by)?.name ?? '' })),
      /** Somebody else filled in what is hidden, and only they send it anywhere new: until it is filled in again. */
      refill: sites === null && s.filledBy !== viewer && hiddenIn(fields ?? []).length > 0,
      uses: aina.secrets.uses(id),
    }
  }

  const wrong = (path: string, message: string) => fail.invalid([{ path, message }])

  /**
   * Whether what is hidden may stay as it is. Whoever takes a project over must not be able to have what others
   * filled in sent to themselves, so where it goes grows only together with what goes.
   */
  function mayKeep(before: SecretRow, by: UserId, now: Pick<SecretInput, 'sites' | 'header' | 'prefix'>): boolean {
    if (before.kind === 'key' && (before.header !== now.header || before.prefix !== (now.prefix ?? ''))) return false
    const { sites } = before
    if (sites === null) return now.sites === null || before.filledBy === by
    return now.sites?.every((s) => sites.includes(s)) ?? false
  }

  /** `among`: the project it is for, when it is one of several that are being given the item. */
  function save(owner: SecretOwner, session: Session, input: SecretInput, among?: string): SecretRow {
    const { actor } = session
    if (actor.kind !== 'human') return fail.notFound()
    const own = aina.secrets.of(owner)
    const before = input.secretId ? (own.find((s) => s.id === input.secretId) ?? fail.notFound()) : null
    const { kind, name, agents } = input
    if (before && before.kind !== kind) return fail.notFound()
    const { problems } = text.secrets
    if (!before && own.length >= secretLimits.perOwner) {
      const max = secretLimits.perOwner
      fail.notAllowed(among === undefined ? problems.tooMany(max) : problems.tooManyIn(among, max))
    }
    if (own.some((s) => s.name === name && s.id !== before?.id)) {
      wrong('name', among === undefined ? problems.nameTaken : problems.nameTakenIn(among))
    }
    const sites = input.sites && [...new Set(input.sites.map(readSiteOf))].sort()
    if (sites?.length === 0 || (kind === 'key' && !sites)) wrong('sites', problems.noSite)
    const { header = '', prefix = '' } = input
    if (kind === 'key' && (!isHeaderName(header) || reservedHeader(header) || !/^[\x20-\x7e]*$/.test(prefix))) {
      wrong('header', problems.header)
    }
    const by = actor.userId
    const old = before && contents.open(before)
    const read = readFields(kind, input.fields, old ?? [], before !== null && mayKeep(before, by, { ...input, sites }))
    const id = before?.id ?? newId.secret()
    const filledBy = before && read.kept ? before.filledBy : by
    const about = {
      ...{ id, owner, name, agents, filledBy, updatedBy: by, updatedAt: deps.now().toISOString() },
      sealed: contents.seal(id, read.fields),
    }
    const row: SecretRow =
      kind === 'key' ? { ...about, kind, sites: sites ?? [], header, prefix } : { ...about, kind, sites }
    aina.secrets.save(row)
    // What was agreed to was about what is in it, and is of no use to an item that lists its sites.
    const stay = sites === null && before?.filledBy === filledBy ? input.agreed : []
    for (const { origin } of aina.secrets.agreed(id)) {
      if (stay && !stay.includes(origin)) aina.secrets.disagree(id, origin)
    }
    return row
  }
  const readSiteOf = (s: string) => readDestination(s) ?? wrong('sites', text.secrets.problems.site(s))

  const recorded = <T>(h: Handle, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T =>
    aina.withEvent(h.project.id, eventRecord(meta, 0, detail), fn)
  const logged = <T>(h: Handle, meta: WriteMeta, detail: ChangeDetail, fn: () => T): T => {
    const value = recorded(h, meta, detail, fn)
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
        secrets: manages ? rows.map((s) => full(s, h.project.owner)) : [],
        /** What an automation may name. */
        usable: atLeast(h.role, 'develop')
          ? aina.secrets.keys({ project: h.project.id }).map((s) => ({
              ...{ id: s.id, name: s.name, sites: s.sites, header: s.header },
              readable: keyIn(s) !== null,
            }))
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

  /** The item, if this agent may use it right now. */
  function openTo(session: Session, id: SecretId): { readonly row: SecretRow; readonly agent: AgentFacts } {
    const { actor } = session
    const agent = actor.kind === 'agent' ? aina.agent(actor.agentId) : null
    const row = aina.secrets.get(id)
    if (actor.kind !== 'agent' || !agent || !row?.agents) return fail.notFound()
    if ('project' in row.owner) {
      const h = gate.open(session, row.owner.project, { mode: 'write', role: 'develop' })
      if (!h.ok) throw new Abort(h.error)
      return { row, agent }
    }
    const person = aina.user(actor.owner)
    const mine = row.owner.user === actor.owner && actor.tokenProjects === 'all'
    return mine && !agent.revoked && person && !person.disabled ? { row, agent } : fail.notFound()
  }

  /** The page something is to be filled in on: one that nobody on the way can read, and whose site is known. */
  function pageAt(origin: string | null): Origin {
    const page = readOrigin(origin)
    if (!page) return fail.notAllowed(text.secrets.problems.noOrigin)
    const { target, secure } = page
    if (!secure && !deps.browserOpened().some((a) => opens(a, target, null))) {
      fail.notAllowed(text.secrets.problems.notSecure(page.origin))
    }
    return page
  }

  /** For agents' browsers (browser.ts). `origin` is of the frame the field is in, as the browser says. */
  const onPages = {
    /** What goes into the field, when it may go there now. */
    filling(session: Session, input: { secretId: SecretId; field: string; origin: string | null }): Filling {
      const { row } = openTo(session, input.secretId)
      const { problems } = text.secrets
      const fields = contents.open(row) ?? fail.notAllowed(problems.unreadable)
      const names = fields.map((f) => f.name)
      const field = fieldNamed(fields, input.field) ?? fail.notAllowed(problems.noSuchField(input.field, names))
      const { origin, target } = pageAt(input.origin)
      if (row.sites) {
        if (!covers(row)(target)) fail.notAllowed(problems.notThere(target.host, row.sites))
      } else if (field.kind === 'hidden' && !aina.secrets.agreed(row.id).some((a) => a.origin === origin)) {
        fail.notAllowed(problems.askFirst(origin))
      }
      return { row, field, origin }
    },
    filled(session: Session, { row, field, origin }: Filling, result: string): void {
      const { actor } = session
      const name = (actor.kind === 'agent' && aina.agent(actor.agentId)?.name) || ''
      const host = readOrigin(origin)?.target.host ?? ''
      noteUse(row, { by: { kind: 'agent', name }, host, method: 'fill', result, fields: [field.name] })
    },

    /** What to ask the agent's person, or `agreed` when they already have. */
    question(session: Session, input: { secretId: SecretId; origin: string | null }): SiteQuestion | 'agreed' {
      const { row } = openTo(session, input.secretId)
      const { problems } = text.secrets
      const fields = contents.open(row) ?? fail.notAllowed(problems.unreadable)
      const { origin, target } = pageAt(input.origin)
      if (row.sites) {
        return covers(row)(target) ? 'agreed' : fail.notAllowed(problems.notThere(target.host, row.sites))
      }
      const hidden = hiddenIn(fields).map((f) => f.name)
      if (!hidden.length || aina.secrets.agreed(row.id).some((a) => a.origin === origin)) return 'agreed'
      const { actor } = session
      if (actor.kind !== 'agent' || row.filledBy !== actor.owner) fail.notAllowed(problems.notYours)
      return { secretId: row.id, name: row.name, origin, hidden, savedAt: row.updatedAt }
    },
    /** A person said yes to it. Not to an item that has changed since, which is not what they were shown. */
    agree(person: UserId, q: SiteQuestion): boolean {
      const row = aina.secrets.get(q.secretId)
      if (row?.updatedAt !== q.savedAt || row.sites !== null || row.filledBy !== person) return false
      aina.secrets.agree(row.id, { origin: q.origin, by: person, at: deps.now().toISOString() })
      return true
    },
  }

  const humanOf = ({ actor }: Session) => (actor.kind === 'human' ? actor : fail.notFound())

  const account = {
    mine(session: Session) {
      const { userId } = humanOf(session)
      return { secrets: aina.secrets.of({ user: userId }).map((s) => full(s, userId)) }
    },
    /** Everything this person may change: their own, and what is in the projects they own. */
    all(session: Session) {
      const { userId } = humanOf(session)
      const owned = gate.readable(session).filter((h) => h.role === 'owner')
      return {
        mine: account.mine(session).secrets,
        projects: owned.flatMap(({ project: { id: projectId } }) => {
          const secrets = aina.secrets.of({ project: projectId }).map((s) => full(s, userId))
          return secrets.length ? [{ projectId, secrets }] : []
        }),
      }
    },
    /** In all of them or in none. */
    saveToProjects(session: Session, meta: WriteMeta, { projectIds, ...input }: NewInProjects) {
      const handles = [...new Set(projectIds)].map((id) => {
        const h = gate.open(session, id, { mode: 'write', role: 'owner' })
        if (!h.ok) throw new Abort(h.error)
        return h.value
      })
      const detail = { change: 'secret', kind: input.kind, name: input.name, did: 'created' } as const
      const ids = aina.transaction(() =>
        handles.map((h) =>
          recorded(h, meta, detail, () => save({ project: h.project.id }, session, input, h.project.name).id),
        ),
      )
      // Only now: a project's log is a file of its own, and would keep what was undone here.
      for (const h of handles) deps.stores.drainEvents(h.project.id)
      return { ids }
    },
    save: (session: Session, input: SecretInput) => ({
      id: save({ user: humanOf(session).userId }, session, input).id,
    }),
    remove(session: Session, id: SecretId) {
      const own = aina.secrets.of({ user: humanOf(session).userId })
      if (!own.some((s) => s.id === id)) return fail.notFound()
      aina.secrets.remove(id)
      return {}
    },

    /**
     * The items an agent can use: its person's own, and those of the projects it develops in. With `secretId` that
     * one alone, and what its text says.
     */
    forAgent(session: Session, secretId: SecretId | null) {
      const { actor } = session
      if (actor.kind !== 'agent') return fail.notFound()
      const said = (s: SecretRow, project: { id: ProjectId; name: string } | null, withText: boolean) => ({
        ...{ id: s.id, kind: s.kind, name: s.name, sites: s.sites, project },
        ...(s.kind === 'key' ? { header: s.header } : {}),
        fields: (contents.open(s) ?? []).map((f) => ({
          ...{ name: f.name, kind: f.kind },
          ...(withText && f.kind === 'text' ? { value: f.value } : {}),
        })),
      })
      if (secretId !== null) {
        const { row, agent } = openTo(session, secretId)
        const project = 'project' in row.owner ? aina.project(row.owner.project) : null
        const secret = said(row, project && { id: project.id, name: project.name }, true)
        const read = secret.fields.filter((f) => f.kind === 'text').map((f) => f.name)
        const by = { kind: 'agent', name: agent.name } as const
        if (read.length) noteUse(row, { by, host: '', method: 'read', result: 'ok', fields: read })
        return { secrets: [secret] }
      }
      const personal = actor.tokenProjects === 'all' ? aina.secrets.of({ user: actor.owner }) : []
      const projects = gate.readable(session).filter((h) => atLeast(h.role, 'develop'))
      const all = [
        ...personal.map((s) => [s, null] as const),
        ...projects.flatMap(({ project: { id, name } }) =>
          aina.secrets.of({ project: id }).map((s) => [s, { id, name }] as const),
        ),
      ]
      return { secrets: all.flatMap(([s, project]) => (s.agents ? [said(s, project, false)] : [])) }
    },

    async send(session: Session, input: SendInput) {
      const keyFor = () => {
        const { row, agent } = openTo(session, input.secretId)
        return row.kind === 'key' ? { row, agent } : fail.notFound()
      }
      const { row, agent } = keyFor()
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
      noteSent(row, { kind: 'agent', name: agent.name }, input, [], sent)
      // Whatever was taken away while it was out counts for the answer too.
      keyFor()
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

  return { project, account, onPages, openTo, forSending, open: contents.open, noteSent, covers, forget }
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
