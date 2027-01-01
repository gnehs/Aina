import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/server'
import type { Drawing } from '../apps/drawing/draw'
import type { Apps } from '../apps/service'
import type { WriteMeta } from '../changes/committer'
import { type ChangeFilter, listChanges, type UndoResolution, type UndoTarget, undo } from '../changes/history'
import type { AgentAccess, AtLeast, ProjectFacts } from '../core/access'
import {
  type Actor,
  type ActorSnapshot,
  actorKey,
  assertSession,
  principalOf,
  type Session,
  type Via,
} from '../core/actor'
import type { Image } from '../core/avatar'
import type { ChangeDetail, ChangeRecord } from '../core/change'
import type { ConnectDesk } from '../core/connect'
import { Abort, type ChangeReceipt, fail } from '../core/errors'
import {
  type InviteId,
  type LoginId,
  type LoginLinkId,
  type NodeId,
  newId,
  type PasskeyId,
  type ProjectId,
  type RestorePointId,
  type Rev,
  type SectionId,
  type UserId,
} from '../core/ids'
import type { Language } from '../core/languages'
import { canTransition, isNameOf, type ProjectLifecycle } from '../core/lifecycle'
import { draftLink } from '../core/links'
import { inLanguage, serverLanguage } from '../core/speaking'
import type { SampleKind } from '../core/starters'
import type { TableResolver } from '../core/table'
import { text } from '../core/text'
import { isPast } from '../core/time'
import { searchProjects } from '../fts/search'
import type { Gate, Handle, WriteHandle } from '../gate/gate'
import type { ReadView } from '../gate/view'
import type { AppVersion, RestorePoint, Snapshots } from '../snapshots/engine'
import { activeAdmin, changeAdmin, disableAccount, enableAccount, ssoOnly } from '../store/account-state'
import type { AinaDb, SecurityActor, SecurityEvent, SecurityEventKind } from '../store/aina-db'
import { failpoint } from '../store/failpoint'
import type { PersonaFacts } from '../store/personas'
import type { ProjectStores } from '../store/project-store'
import type { Vault } from '../store/vault'
import type { About } from './about'
import type { Addresses } from './addresses'
import { createAppAccess } from './app-access'
import type { AppCalls } from './app-calls'
import type { AppConnectionsService } from './app-connections'
import { createAppReach } from './app-reach'
import type { Automation } from './automation'
import type { Avatars } from './avatars'
import type { Backends } from './backends'
import type { Browser } from './browser'
import { createCalendarChoices } from './calendar'
import { createCalendarFeeds } from './calendar-feeds'
import type { Deletion } from './deletion'
import type { Exports } from './exports'
import { avatarPath, type FaceBook, type Faces, viewerOf } from './faces'
import type { Files } from './files'
import { createHome } from './home'
import type { MapCache } from './map-cache'
import { createNotices } from './notices'
import type { Personas } from './personas'
import type { Push } from './push'
import type { Secrets } from './secrets'
import { createSections } from './sections'
import { type SettingsAdmin, ssoConnection } from './settings'
import { createSharing, type TokenIssuer } from './sharing'
import { refuseSimilarName } from './similar'
import type { Starters } from './starters'
import type { Terminal } from './terminal'
import type { Usage } from './usage'
import { createViewLinks } from './view-links'

/**
 * Platform capabilities handed to `platform` and `account` actions. Each function takes the handle it
 * needs, typed with the minimum role, so an action declared with too low a role does not compile
 * when it calls an owner-only capability.
 */
export type ProjectServices = ReturnType<typeof createServices>['project']
export type AccountServices = ReturnType<typeof createServices>['account']

/**
 * Credential work that lives in auth/ (hashing, WebAuthn, one-time links), handed in by app.ts because
 * actions may not import auth/.
 */
/** Aina asks for no extensions; leaving the field out keeps the type close to the browser's own JSON shape. */
export type PasskeyCreationOptions = Omit<PublicKeyCredentialCreationOptionsJSON, 'extensions'>

export type CredentialOps = {
  hashPassword(password: string): Promise<string>
  /** The account's current password, counted by the login throttle. */
  checkPassword(userId: UserId, password: string): Promise<'ok' | 'wrong' | { readonly retryAfterMs: number }>
  /** null when this Aina's address cannot use passkeys (plain HTTP that is not localhost). */
  readonly passkeys: () => {
    readonly rpId: string
    options(account: { userId: UserId; username: string; displayName: string }): Promise<PasskeyCreationOptions>
    /** Verifies a registration for this account and stores the passkey. False when it does not verify. */
    register(userId: UserId, response: unknown, name: string): Promise<boolean>
  } | null
  /** null while SSO is not set up. The client secret is not here, so no action can return it. */
  readonly sso: () => {
    readonly issuer: string
    readonly name: string
    readonly group: string | null
    readonly adminGroup: string | null
    /** How recent the admin's own SSO login must be to turn SSO-only on. */
    readonly confirmedForMs: number
  } | null
  /** A new SCIM token for `issuer`, shown this once. */
  issueScimToken(issuer: string, by: UserId): string
  issueInvite(by: UserId, opts: { username: string | null; isAdmin: boolean }): { token: string; expiresAt: string }
  /** Also writes the link into the account's security record, naming `by`. */
  issueResetLink(by: UserId, userId: UserId): { token: string; expiresAt: string }
  issueToken: TokenIssuer
}

export type ServiceDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly vault: Vault
  readonly snapshots: Snapshots
  readonly tables: TableResolver
  readonly credentials: CredentialOps
  readonly files: Files['project']
  readonly exports: Exports['project']
  readonly drawing: Pick<Drawing, 'page'>
  readonly apps: Apps['project']
  readonly backends: Pick<Backends, 'whileStopped' | 'problem'>
  readonly appConnections: AppConnectionsService
  readonly browser: Browser
  readonly appCalls: AppCalls
  readonly terminal: Terminal
  readonly usage: Usage
  readonly maps: MapCache
  readonly about: About
  readonly push: Push
  readonly addresses: Addresses
  readonly deletion: Deletion
  /** Made after the services, since it works through `invoke` like any caller. */
  readonly starters: () => Starters
  readonly connect: ConnectDesk
  readonly automation: Automation
  readonly faces: FaceBook
  readonly avatars: Avatars
  readonly personas: Personas
  readonly secrets: Secrets
  readonly settings: SettingsAdmin
  readonly log: (message: string, error: unknown) => void
  /** Where people and agents reach this Aina now, without a trailing slash. */
  readonly siteUrl: () => string
}

type Persona = Pick<PersonaFacts, 'id' | 'name'>

export function snapshotOf(aina: AinaDb, actor: Actor, persona?: Persona | null): ActorSnapshot {
  const nameOf = (id: string) => aina.user(principalOf(actor))?.name ?? id
  switch (actor.kind) {
    case 'human':
      return { kind: 'human', userId: actor.userId, name: nameOf(actor.userId) }
    case 'agent': {
      const agent = aina.agent(actor.agentId)
      return {
        kind: 'agent',
        agentId: actor.agentId,
        name: agent?.name ?? actor.agentId,
        ...(agent?.system ? { system: agent.system } : {}),
        ...(persona ? { persona: { id: persona.id, name: persona.name } } : {}),
        onBehalfOf: { userId: actor.owner, name: nameOf(actor.owner) },
      }
    }
    case 'automation':
      return { kind: 'automation', source: actor.source, authorizedBy: actor.authorizedBy }
  }
}

export function writeMetaFor(
  aina: AinaDb,
  session: Session,
  action: string,
  wire: {
    reason?: string | undefined
    task_id?: string | undefined
    model?: string | undefined
    dry_run?: boolean | undefined
  },
  persona?: Persona | null,
): WriteMeta {
  return {
    action,
    actor: snapshotOf(aina, session.actor, persona),
    // Changes of two personas in a row are not one run of work (store/outbox.ts).
    actorKey: persona ? `${actorKey(session.actor)}/${persona.id}` : actorKey(session.actor),
    via: session.via,
    reason: wire.reason ?? null,
    reasonIsClaim: session.actor.kind !== 'human',
    taskId: (wire.task_id ?? null) as WriteMeta['taskId'],
    model: wire.model ?? null,
    dryRun: wire.dry_run ?? false,
  }
}

export function eventRecord(meta: WriteMeta, rev: number, detail: ChangeDetail): ChangeRecord {
  return {
    id: newId.change(),
    kind: 'event',
    rev,
    at: new Date().toISOString(),
    actor: meta.actor,
    actorKey: meta.actorKey,
    via: meta.via as Via,
    action: meta.action,
    reason: meta.reason,
    reasonIsClaim: meta.reasonIsClaim,
    model: meta.model,
    taskId: meta.taskId,
    undoes: [],
    detail,
    rows: [],
  }
}

/** Who made a draft and why, for the drafts area of the sidebar (spec §3). null once it is kept. */
export type DraftInfo = {
  readonly agentName: string
  readonly agentSystem: string | null
  readonly reason: string | null
} & Image
export type ProjectSummary = ProjectFacts & {
  readonly role: string
  readonly draft: DraftInfo | null
  /** Only for people: which of their own sections of the sidebar it is in (actions/sections.ts). */
  readonly sectionId?: SectionId | null
  /** Only for people, and only of projects that are someone else's. */
  readonly ownerName?: string | null
  /** Only for people: an agent is not told that its person, or the owner, keeps anything from it. */
  readonly agentAccess?: { readonly mine: AgentAccess; readonly owner: AgentAccess }
}

/** What a page asks `projects.versions`. `told`: the mark of what it was last told of each of these. */
export type VersionsAsked = {
  readonly trees: readonly ProjectId[]
  readonly faces?: string | undefined
  readonly clocks?: readonly ProjectId[] | undefined
  readonly nodes?: readonly { readonly projectId: ProjectId; readonly nodeId: NodeId }[] | undefined
  readonly told?: { readonly [K in 'browser' | 'terminal' | 'notices']?: string | undefined } | undefined
}
const markOf = (answer: unknown): string => Bun.hash(JSON.stringify(answer)).toString(36)
/** An answer comes along only when it is not the one the page has: a mark of it says no more than it does. */
const newsOf = <T>(told: string, now: T): { mark: string; now?: T } => {
  const mark = markOf(now)
  return mark === told ? { mark } : { mark, now }
}

/** Drafts one agent may have open at once (spec §3). */
export const draftLimit = 5

export function createServices(deps: ServiceDeps) {
  /** Those whose files could not be opened the last time. Every page asks again every two seconds, so each is logged once. */
  const unopened = new Set<ProjectId>()
  /** Null where the project's files cannot be opened: that keeps no one from hearing of the others. */
  const clockOf = ({ project: { id }, view }: Handle<'read', 'view'>): Rev | null => {
    try {
      const clock = view().basis()
      unopened.delete(id)
      return clock
    } catch (e) {
      if (!unopened.has(id))
        deps.log(
          inLanguage(serverLanguage(), () => text.cli.projectUnopened(id)),
          e,
        )
      unopened.add(id)
      return null
    }
  }
  const { aina, stores, gate, snapshots, tables, credentials, faces } = deps

  /** Whatever runs by itself in a project stops in the very step that archives it. The servers of its apps: app.ts. */
  const setLifecycle = (id: ProjectId, to: ProjectLifecycle, event: ChangeRecord) =>
    aina.transaction(() => {
      aina.setLifecycle(id, to, event)
      if (to === 'retired') deps.automation.archived(id)
    })

  const lifecycle = {
    transition(h: Handle<'manage', 'owner'>, meta: WriteMeta, to: ProjectLifecycle): ProjectFacts {
      const now = aina.project(h.project.id) ?? fail.notFound()
      if (!canTransition(now.lifecycle, to)) fail.notAllowed(text.rules.lifecycleTransition(now.lifecycle, to))
      if (to === 'retired') snapshots.create(h, { kind: 'auto', cause: 'before_retire', by: meta.actor })
      setLifecycle(now.id, to, eventRecord(meta, 0, { change: 'lifecycle', from: now.lifecycle, to }))
      stores.drainEvents(now.id)
      return aina.project(now.id) ?? fail.notFound()
    },

    /** A draft becomes a real project once its owner works in it or shares it; only looking does not count. */
    keepDraft(h: Handle<'manage', 'owner'>, meta: WriteMeta): void {
      if (h.session.actor.kind !== 'human' || aina.project(h.project.id)?.lifecycle !== 'draft') return
      lifecycle.transition(h, meta, 'active')
    },

    /** keepDraft after a content write, which runs with a write handle: the owner's edit keeps the draft. */
    keepEditedDraft(session: Session, projectId: ProjectId, meta: WriteMeta): void {
      if (session.actor.kind !== 'human' || meta.dryRun) return
      if (aina.project(projectId)?.lifecycle !== 'draft') return
      const h = gate.open(session, projectId, { mode: 'manage', role: 'owner' })
      if (h.ok) lifecycle.keepDraft(h.value, meta)
    },

    /** Only what is archived, so nothing in it is in use, and only by its name, so it is not the wrong one. */
    delete(h: Handle<'manage', 'owner'>, name: string) {
      if (h.project.lifecycle !== 'retired') fail.notAllowed(text.rules.deleteArchivedOnly)
      if (!isNameOf(name, h.project.name)) fail.notAllowed(text.rules.deleteOtherName)
      deps.deletion.delete(h.project.id, () => record(h.session, 'project_deleted', h.project.name))
      return {}
    },

    /** An agent retires a draft it created itself (spec §3); a person, any draft they own. */
    retireDraft(h: Handle<'manage', AtLeast<'develop'>>, meta: WriteMeta): ProjectFacts {
      const now = aina.project(h.project.id) ?? fail.notFound()
      const actor = h.session.actor
      const mine =
        now.lifecycle === 'draft' &&
        (actor.kind === 'human' ? h.role === 'owner' : actor.kind === 'agent' && now.createdByAgent === actor.agentId)
      if (!mine) fail.notAllowed(text.rules.draftOnly)
      snapshots.create(h, { kind: 'auto', cause: 'before_retire', by: meta.actor })
      setLifecycle(now.id, 'retired', eventRecord(meta, 0, { change: 'lifecycle', from: now.lifecycle, to: 'retired' }))
      stores.drainEvents(now.id)
      return aina.project(now.id) ?? fail.notFound()
    },
  }

  const draftOf = (p: ProjectFacts, { image }: Faces): DraftInfo | null => {
    if (p.lifecycle !== 'draft' || !p.createdByAgent) return null
    const agent = aina.agent(p.createdByAgent)
    return {
      agentName: agent?.name ?? p.createdByAgent,
      agentSystem: agent?.system ?? null,
      reason: aina.createdReason(p.id),
      ...image(p.createdByAgent),
    }
  }

  const sections = createSections(aina, gate)
  const home = createHome(aina, gate, clockOf)
  const calendar = createCalendarChoices(aina, gate)
  const calendarFeeds = createCalendarFeeds(aina, gate)

  const projects = {
    /** A new project as its creator is answered. An agent also gets what to hand its person, and what to do next. */
    created(facts: ProjectFacts, site: string | null) {
      if (!facts.createdByAgent) return facts
      return { ...facts, url: draftLink(site ?? deps.siteUrl(), facts.id), next: text.rules.draftNext(draftLimit) }
    },

    /** Humans create active projects; agents with the permission create drafts owned by their person. */
    create(
      session: Session,
      meta: WriteMeta,
      input: { name: string; ignoreSimilar?: boolean | undefined },
      /** Chosen beforehand by a caller that must know the project whatever happens next (starters.ts). */
      id: ProjectId = newId.project(),
    ): ProjectFacts {
      assertSession(session)
      const actor = session.actor
      if (actor.kind === 'automation' || (actor.kind === 'agent' && !actor.canCreateProjects)) {
        fail.notAllowed(text.rules.agentCannotCreateProjects)
      }
      if (actor.kind === 'agent') {
        // Those it can see: how many its person keeps from it is not its to know.
        const open = gate.readable(session).filter(({ project: p }) => p.lifecycle === 'draft')
        if (open.filter((h) => h.project.createdByAgent === actor.agentId).length >= draftLimit)
          fail.notAllowed(text.rules.draftLimit(draftLimit))
        if (!input.ignoreSimilar) refuseSimilarName(gate, session, input.name, null)
      }
      const facts: ProjectFacts = {
        id,
        name: input.name,
        owner: principalOf(actor),
        lifecycle: actor.kind === 'agent' ? 'draft' : 'active',
        icon: null,
        createdByAgent: actor.kind === 'agent' ? actor.agentId : null,
        memberAgents: false,
        appsLiveFrom: new Date().toISOString(),
      }
      aina.createProject(
        { ...facts, createdReason: actor.kind === 'agent' ? meta.reason : null },
        eventRecord(meta, 0, { change: 'created', name: input.name, lifecycle: facts.lifecycle }),
      )
      stores.drainEvents(facts.id)
      return facts
    },
    list(session: Session): ProjectSummary[] {
      const seen = faces.of(session)
      const human = session.actor.kind === 'human'
      const filed = human ? sections.filed(session) : null
      return gate.readable(session).map((h) => ({
        ...h.project,
        role: h.role,
        draft: draftOf(h.project, seen),
        ...(human && {
          agentAccess: sharing.agentAccessOf(h),
          sectionId: filed?.get(h.project.id) ?? null,
          ...(h.role !== 'owner' && { ownerName: aina.user(h.project.owner)?.name ?? null }),
        }),
      }))
    },
    /** Every project this session can read, to be read through its own view. */
    readable: (session: Session) => gate.readable(session),
    /**
     * How the list, the trees and the pages someone has on the screen are now, in as few bytes as it takes to see
     * that one of them changed. Only the projects asked about are opened; one they cannot read is left out, and so
     * is a node they cannot see.
     */
    versions(session: Session, { trees, faces: facesKnown, clocks = [], nodes = [], told = {} }: VersionsAsked) {
      const asked = new Set(trees)
      /** Only how far these have come, not their trees: what a calendar on the screen follows. */
      const followed = new Set([...trees, ...clocks, ...nodes.map((n) => n.projectId)])
      const open = gate.readable(session).filter((h) => followed.has(h.project.id))
      const viewer = viewerOf(session)
      const seen = [...(viewer ? aina.avatars.seenBy(viewer) : [])]
      const faces = markOf(seen.toSorted())
      const clock = new Map(open.map((h) => [h.project.id, clockOf(h)]))
      return {
        list: markOf([projects.list(session), sections.list(session)]),
        trees: Object.fromEntries(
          open.filter((h) => asked.has(h.project.id)).map((h) => [h.project.id, h.view().treeChangedAt()]),
        ),
        clocks: Object.fromEntries([...clock].flatMap(([id, at]) => (at === null ? [] : [[id, at]]))),
        nodes: Object.fromEntries(
          open.flatMap((h) => {
            const mine = nodes.filter((n) => n.projectId === h.project.id)
            if (!mine.length || clock.get(h.project.id) === null) return []
            const view = h.view()
            return mine.flatMap(({ nodeId }) => (view.findNode(nodeId) ? [[nodeId, view.changedAt(nodeId)]] : []))
          }),
        ),
        faces,
        ...(faces !== facesKnown && {
          images: Object.fromEntries(seen.map(([id, hash]) => [id, avatarPath(id, hash)])),
        }),
        ...(told.browser !== undefined && { browser: newsOf(told.browser, deps.browser.account.overview(session)) }),
        ...(told.terminal !== undefined && {
          terminal: newsOf(told.terminal, deps.terminal.account.overview(session)),
        }),
        ...(told.notices !== undefined && { notices: newsOf(told.notices, notices.current(session)) }),
      }
    },
  }

  /** Account actions are humanOnly; this narrows the actor for them. */
  const humanOf = (session: Session) => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor : fail.notFound()
  }

  /** How the web shows a security record entry: an admin by name, never by account id. */
  const shown = (e: SecurityEvent) => ({
    id: e.id,
    kind: e.kind,
    by: e.by.kind === 'admin' ? { kind: 'admin' as const, name: e.by.name } : e.by,
    device: e.device,
    ip: e.ip,
    label: e.label,
    at: e.at,
  })

  /**
   * The account's own browser, for its security record: the device and address of the login this
   * session came from.
   */
  const record = (session: Session, kind: SecurityEventKind, label: string | null = null) => {
    const actor = humanOf(session)
    const login = aina.loginsOf(actor.userId).find((l) => l.id === actor.loginId)
    const by: SecurityActor = { kind: 'self' }
    aina.addSecurityEvent(
      actor.userId,
      { kind, by, device: login?.device ?? null, ip: login?.ip ?? null, label },
      new Date().toISOString(),
    )
  }

  /** An admin acting on someone else's account, as that account's record names them. */
  const asAdmin = (adminId: UserId): SecurityActor => ({
    kind: 'admin',
    userId: adminId,
    name: aina.user(adminId)?.name ?? adminId,
  })

  /** `notice`: a reset the account has not acknowledged yet, shown once after it until dismissed. */
  const me = (session: Session) => {
    const user = aina.user(humanOf(session).userId) ?? fail.notFound()
    const reset = aina.unseenReset(user.id)
    return {
      id: user.id,
      username: user.username,
      displayName: user.name,
      isAdmin: user.isAdmin,
      timezone: user.timezone,
      language: user.language,
      ...faces.of(session).image(user.id),
      notice: reset ? shown(reset) : null,
      /** False for someone who came in by a one-time link and has set nothing up yet: logging out would lock them out. */
      canLogIn: Object.values(waysIn(user.id)).some((n) => n > 0),
    }
  }

  const securityLog = {
    list: (session: Session) => ({ events: aina.securityEvents(humanOf(session).userId, 200).map(shown) }),
    dismissNotice(session: Session) {
      aina.markResetsSeen(humanOf(session).userId, new Date().toISOString())
      return {}
    },
  }

  const logins = {
    list(session: Session) {
      const actor = humanOf(session)
      return aina.loginsOf(actor.userId).map((l) => ({
        id: l.id,
        device: l.device,
        ip: l.ip,
        createdAt: l.createdAt,
        lastUsedAt: l.lastUsedAt,
        current: l.id === actor.loginId,
      }))
    },
    logout: (session: Session) => aina.deleteLogin(humanOf(session).loginId),
    logoutOthers(session: Session): number {
      const actor = humanOf(session)
      return aina.deleteOtherLogins(actor.userId, actor.loginId)
    },
    /** Ends one of the person's own logins and returns the rest. */
    end(session: Session, id: LoginId) {
      if (!logins.list(session).some((l) => l.id === id)) fail.notFound()
      aina.deleteLogin(id)
      return logins.list(session)
    },
  }

  const profile = {
    update(session: Session, input: { displayName: string; timezone: string; language?: Language | null | undefined }) {
      const { userId } = humanOf(session)
      const language = input.language === undefined ? (aina.user(userId)?.language ?? null) : input.language
      aina.updateProfile(userId, { name: input.displayName, timezone: input.timezone, language })
      return me(session)
    },
  }

  /** Asked each time, as admins change it while the server runs. */
  const ssoNow = credentials.sso
  const onlySso = () => ssoOnly(aina, ssoNow()?.issuer ?? null)
  const linkOf = (userId: UserId) => {
    const sso = ssoNow()
    return sso ? aina.identities.ofUser(sso.issuer, userId) : null
  }

  /** The ways the person could log in with today, not counting one-time links. */
  const waysIn = (userId: UserId) => {
    const own = !onlySso()
    return {
      password: own && aina.user(userId)?.hasPassword === true && aina.setting('password_login') === 'on' ? 1 : 0,
      passkeys: own ? aina.passkeysOf(userId).length : 0,
      sso: linkOf(userId) ? 1 : 0,
    }
  }

  const security = {
    read(session: Session) {
      const user = aina.user(humanOf(session).userId) ?? fail.notFound()
      const link = linkOf(user.id)
      const sso = ssoNow()
      return {
        /** null when this Aina has no SSO. */
        sso: sso && {
          name: sso.name,
          only: onlySso(),
          link: link && {
            label: link.label,
            linkedAt: link.linkedAt,
            lastUsedAt: link.lastUsedAt,
            /** The identity service keeps this person over SCIM, so it can still turn the account off after unlinking. */
            managed: aina.directory.personBySubject(sso.issuer, link.subject) !== null,
          },
        },
        hasPassword: user.hasPassword,
        passwordLogin: aina.setting('password_login') === 'on',
        /** null when passkeys cannot be used at this address. */
        rpId: credentials.passkeys()?.rpId ?? null,
        /** The WebAuthn user handle, base64url, for the browser's credential-sync signals. */
        userHandle: Buffer.from(user.id).toString('base64url'),
        passkeys: aina.passkeysOf(user.id).map((p) => ({
          id: p.id,
          credentialId: p.credentialId,
          name: p.name,
          createdAt: p.createdAt,
          lastUsedAt: p.lastUsedAt,
        })),
      }
    },

    async setPassword(session: Session, input: { currentPassword?: string | undefined; newPassword: string }) {
      const actor = humanOf(session)
      const user = aina.user(actor.userId) ?? fail.notFound()
      if (user.hasPassword) {
        if (!input.currentPassword) fail.notAllowed(text.rules.currentPasswordRequired)
        const check = await credentials.checkPassword(user.id, input.currentPassword ?? '')
        if (check === 'wrong') fail.notAllowed(text.rules.wrongPassword)
        if (typeof check === 'object')
          fail.notAllowed(text.rules.passwordThrottled(Math.ceil(check.retryAfterMs / 1000)))
      }
      const hash = await credentials.hashPassword(input.newPassword)
      return aina.transaction(() => {
        aina.setPasswordHash(user.id, hash)
        record(session, 'password_set')
        return { ended: aina.deleteOtherLogins(user.id, actor.loginId) }
      })
    },

    /** Also ends the logins the password opened on other devices. */
    removePassword(session: Session) {
      const { userId, loginId } = humanOf(session)
      aina.transaction(() => {
        const { passkeys, sso } = waysIn(userId)
        if (passkeys + sso === 0) fail.notAllowed(text.rules.lastLoginMethod)
        aina.setPasswordHash(userId, null)
        aina.deleteLoginsOpenedBy(userId, { kind: 'password' }, loginId)
        record(session, 'password_removed')
      })
      return security.read(session)
    },

    passkeyOptions(session: Session) {
      const user = aina.user(humanOf(session).userId) ?? fail.notFound()
      const passkeys = credentials.passkeys() ?? fail.notAllowed(text.rules.passkeysUnavailable)
      return passkeys.options({ userId: user.id, username: user.username, displayName: user.name })
    },

    async addPasskey(session: Session, response: unknown) {
      const actor = humanOf(session)
      const passkeys = credentials.passkeys() ?? fail.notAllowed(text.rules.passkeysUnavailable)
      const device = aina.loginsOf(actor.userId).find((l) => l.id === actor.loginId)?.device ?? text.auth.unknownDevice
      if (!(await passkeys.register(actor.userId, response, device)))
        fail.notAllowed(text.rules.passkeyRegistrationFailed)
      record(session, 'passkey_added', device)
      return security.read(session)
    },

    renamePasskey(session: Session, passkeyId: PasskeyId, name: string) {
      if (!aina.renamePasskey(humanOf(session).userId, passkeyId, name)) fail.notFound()
      return security.read(session)
    },

    /** Also ends the logins this passkey opened on other devices. */
    removePasskey(session: Session, passkeyId: PasskeyId) {
      const { userId, loginId } = humanOf(session)
      aina.transaction(() => {
        const passkey = aina.passkeysOf(userId).find((p) => p.id === passkeyId) ?? fail.notFound()
        const { password, passkeys, sso } = waysIn(userId)
        if (password + Math.max(0, passkeys - 1) + sso === 0) fail.notAllowed(text.rules.lastLoginMethod)
        aina.deletePasskey(userId, passkeyId)
        aina.deleteLoginsOpenedBy(userId, { kind: 'passkey', passkeyId }, loginId)
        record(session, 'passkey_removed', passkey.name)
      })
      return security.read(session)
    },

    /** Also ends the logins SSO opened on other devices. Linking runs through the browser: auth/sso.ts. */
    unlinkSso(session: Session) {
      const { userId, loginId } = humanOf(session)
      aina.transaction(() => {
        const link = linkOf(userId) ?? fail.notFound()
        const { password, passkeys } = waysIn(userId)
        if (password + passkeys === 0) fail.notAllowed(text.rules.lastLoginMethod)
        aina.identities.unlink(userId, new Date().toISOString())
        aina.deleteLoginsOpenedBy(userId, { kind: 'sso' }, loginId)
        record(session, 'sso_unlinked', link.label)
      })
      return security.read(session)
    },
  }

  /**
   * Server administration. Anyone else gets not_found, the same as an action that does not exist.
   * Nothing here opens a project handle: an admin sees accounts and links, never project content.
   */
  const adminOf = (session: Session) => {
    const actor = humanOf(session)
    return activeAdmin(aina, actor.userId) ? actor : fail.notFound()
  }
  const ssoConfirmed = (actor: { userId: UserId; loginId: LoginId }) => {
    const login = aina.loginsOf(actor.userId).find((l) => l.id === actor.loginId)
    const sso = ssoNow()
    if (!sso || login?.method !== 'sso' || !linkOf(actor.userId)) return false
    // It has to have been with the identity service and the client as they are now.
    const changed = aina.settings.changedAt(ssoConnection)
    if (changed && Date.parse(login.createdAt) <= Date.parse(changed)) return false
    return !isPast(Date.parse(login.createdAt) + sso.confirmedForMs, Date.now())
  }
  /** For the settings that have an action of their own: the others write theirs in store/server-settings.ts. */
  const changedSetting = (by: UserId, change: Omit<Parameters<AinaDb['settings']['note']>[0], 'at'>) =>
    aina.settings.note({ ...change, at: new Date().toISOString() }, { userId: by, name: aina.user(by)?.name ?? by })
  function noted(by: UserId, key: string, was: boolean, is: boolean, set: () => void) {
    aina.transaction(() => {
      set()
      if (was === is) return
      changedSetting(by, { key, change: 'set', before: was ? 'on' : 'off', after: is ? 'on' : 'off' })
    })
  }
  const targetOf = (userId: UserId) => aina.user(userId) ?? fail.notFound()

  const admin = {
    users(session: Session) {
      adminOf(session)
      const now = Date.now()
      const { image } = faces.of(session)
      return {
        users: aina.users().map((u) => ({
          id: u.id,
          username: u.username,
          displayName: u.name,
          ...image(u.id),
          isAdmin: u.isAdmin,
          disabled: u.disabled,
          disabledBy: u.disabledBy,
          sso: linkOf(u.id) !== null,
          hasPassword: u.hasPassword,
          passkeys: aina.passkeysOf(u.id).length,
          createdAt: u.createdAt,
          lastSeenAt: aina.loginsOf(u.id)[0]?.lastUsedAt ?? null,
        })),
        resetLinks: aina.openResetLinks(new Date(now).toISOString()).flatMap((l) => {
          const target = l.userId ? aina.user(l.userId) : null
          if (!target) return []
          return [
            {
              id: l.id,
              userId: target.id,
              username: target.username,
              displayName: target.name,
              /** null: made by the server command. */
              createdBy: l.createdBy ? (aina.user(l.createdBy)?.name ?? l.createdBy) : null,
              createdAt: l.createdAt,
              expiresAt: l.expiresAt,
            },
          ]
        }),
        invites: aina.openInvites().map((i) => ({
          id: i.id,
          username: i.username,
          isAdmin: i.isAdmin,
          createdBy: aina.user(i.createdBy)?.name ?? i.createdBy,
          createdAt: i.createdAt,
          expiresAt: i.expiresAt,
          expired: Date.parse(i.expiresAt) <= now,
        })),
      }
    },

    createInvite(session: Session, input: { username: string | null; isAdmin: boolean }) {
      const actor = adminOf(session)
      if (input.username && aina.userByUsername(input.username)) fail.notAllowed(text.rules.usernameTaken)
      const { token, expiresAt } = credentials.issueInvite(actor.userId, input)
      return { path: `/auth/invite/${token}`, expiresAt }
    },

    revokeInvite(session: Session, inviteId: InviteId) {
      adminOf(session)
      if (!aina.revokeInvite(inviteId, new Date().toISOString())) fail.notFound()
      return {}
    },

    resetLink(session: Session, userId: UserId) {
      const actor = adminOf(session)
      const target = targetOf(userId)
      if (target.disabled) fail.notAllowed(text.rules.resetDisabledUser)
      const { token, expiresAt } = credentials.issueResetLink(actor.userId, target.id)
      return { path: `/auth/reset/${token}`, expiresAt }
    },

    revokeResetLink(session: Session, linkId: LoginLinkId) {
      const actor = adminOf(session)
      aina.transaction(() => {
        const link = aina.loginLink(linkId)
        const target = link?.purpose === 'reset' ? link.userId : null
        const at = new Date().toISOString()
        if (!target || !aina.revokeLoginLink(linkId, at)) return fail.notFound()
        const by = asAdmin(actor.userId)
        aina.addSecurityEvent(target, { kind: 'reset_link_revoked', by, device: null, ip: null, label: null }, at)
      })
      return {}
    },

    setDisabled(session: Session, userId: UserId, disabled: boolean) {
      const actor = adminOf(session)
      const target = targetOf(userId)
      if (disabled && target.id === actor.userId) fail.notAllowed(text.rules.cannotDisableSelf)
      const change = disabled ? disableAccount : enableAccount
      change(aina, target.id, asAdmin(actor.userId), new Date().toISOString())
      return {}
    },

    setAdmin(session: Session, userId: UserId, isAdmin: boolean) {
      const actor = adminOf(session)
      const target = targetOf(userId)
      const result = changeAdmin(aina, target.id, isAdmin, asAdmin(actor.userId), new Date().toISOString())
      if (result === 'last_admin') fail.notAllowed(text.rules.lastAdmin)
      return {}
    },

    settings(session: Session) {
      adminOf(session)
      return { passwordLogin: aina.setting('password_login') === 'on' }
    },

    /** How SSO is set up, what is still open about it, and the directory SCIM keeps. */
    ssoStatus(session: Session) {
      const actor = adminOf(session)
      const sso = ssoNow()
      if (!sso) return { sso: null }
      const token = aina.scimToken.current(sso.issuer)
      const people = aina.directory.people(sso.issuer)
      return {
        sso: {
          name: sso.name,
          issuer: sso.issuer,
          group: sso.group,
          adminGroup: sso.adminGroup,
          only: onlySso(),
          /** Whether this admin's own account is linked; until it is, an SSO login opens some other account. */
          linked: linkOf(actor.userId) !== null,
          /** Whether this admin just logged in with SSO, so turning SSO-only on cannot shut them out. */
          confirmed: ssoConfirmed(actor),
          /** Enabled accounts that SSO-only would leave without a way in. */
          unlinked: aina.users().flatMap((u) => (u.disabled || linkOf(u.id) ? [] : [u.name])),
          scim: {
            endpoint: `${deps.siteUrl()}/scim/v2`,
            token: token && {
              createdBy: aina.user(token.createdBy)?.name ?? token.createdBy,
              createdAt: token.createdAt,
              lastUsedAt: token.lastUsedAt,
              /** Whoever made it is no longer an enabled admin, so it can only turn people off: auth/directory.ts. */
              limited: !activeAdmin(aina, token.createdBy),
            },
            people: people.length,
            /** Not logged in yet, so there is no account to show. */
            waiting: people.filter((p) => aina.identities.bySubject(sso.issuer, p.externalId) === null).length,
            /** People the service wants disabled, refused because no other admin is left. */
            refused: people.filter((p) => p.refusedAt !== null).map((p) => p.attributes.displayName || p.userName),
          },
        },
      }
    },

    /**
     * SSO-only closes password and passkey logins for everyone, so it needs proof that the admin turning
     * it on can come back in: an SSO login of their own, just now, in this browser.
     */
    setSsoOnly(session: Session, only: boolean) {
      const actor = adminOf(session)
      const { issuer, name } = ssoNow() ?? fail.notAllowed(text.rules.ssoNotSetUp)
      if (only && !ssoConfirmed(actor)) fail.notAllowed(text.rules.ssoOnlyNeedsLogin(name))
      noted(actor.userId, 'login.sso_only', onlySso(), only, () => aina.setSetting('sso_only', only ? issuer : ''))
      return admin.ssoStatus(session)
    },

    issueScimToken(session: Session) {
      const actor = adminOf(session)
      const { issuer } = ssoNow() ?? fail.notAllowed(text.rules.ssoNotSetUp)
      const token = credentials.issueScimToken(issuer, actor.userId)
      changedSetting(actor.userId, { key: 'login.scim_token', change: 'replaced', before: null, after: null })
      return { token, endpoint: `${deps.siteUrl()}/scim/v2` }
    },

    revokeScimToken(session: Session) {
      const actor = adminOf(session)
      if (!aina.scimToken.revoke()) fail.notFound()
      changedSetting(actor.userId, { key: 'login.scim_token', change: 'cleared', before: null, after: null })
      return {}
    },

    /**
     * Turning password login off must not lock anyone out: it needs an address passkeys work on or SSO,
     * and every enabled account to have a passkey or an SSO link already.
     */
    updateSettings(session: Session, input: { passwordLogin: boolean }) {
      const actor = adminOf(session)
      aina.transaction(() => {
        if (!input.passwordLogin) {
          const passkeys = credentials.passkeys() !== null
          if (!passkeys && !ssoNow()) fail.notAllowed(text.rules.passwordOffNeedsPasskeys)
          const hasAnother = (id: UserId) => (passkeys && aina.passkeysOf(id).length > 0) || linkOf(id) !== null
          const without = aina.users().filter((u) => !u.disabled && !hasAnother(u.id))
          if (without.length) fail.notAllowed(text.rules.passwordOffWithoutPasskey(without.map((u) => u.name)))
        }
        const was = aina.setting('password_login') === 'on'
        noted(actor.userId, 'login.password', was, input.passwordLogin, () =>
          aina.setSetting('password_login', input.passwordLogin ? 'on' : 'off'),
        )
      })
      return admin.settings(session)
    },
  }

  const search = {
    query: (session: Session, query: string, limit: number) =>
      searchProjects(gate.readable(session), query, limit, tables),
  }

  const history = {
    list(h: Handle, opts: { limit: number } & ChangeFilter) {
      const seen = faces.of(h.session)
      return listChanges(h, tables, opts).map((c) => ({ ...c, actor: seen.actor(c.actor) }))
    },
    undo: (h: WriteHandle, meta: WriteMeta, target: UndoTarget, resolutions: readonly UndoResolution[]) =>
      undo(h, meta, tables, target, resolutions),
  }

  const restorePoints = {
    create: (h: Handle<'write', AtLeast<'develop'>>, meta: WriteMeta, name: string | null) =>
      snapshots.create(h, { kind: 'manual', cause: 'manual', name, by: meta.actor }),
    list(h: Handle) {
      const seen = faces.of(h.session)
      const view = h.view()
      return snapshots.list(h).map(({ app, by, ...p }) => {
        // Named only to whoever sees the app: its title may be kept from an agent.
        const node = app && view.findNode(app.nodeId)
        const name = app && node ? text.apps.pointName(node.title, app.number) : p.name
        return { ...p, name, by: seen.actor(by) }
      })
    },
    /** Reads a restore point as this handle may, after making sure it still may: taking the point out takes a while. */
    readAt: <T>(h: Handle, id: RestorePointId, read: (view: ReadView, point: RestorePoint) => T): Promise<T> =>
      snapshots.readAt(
        h,
        id,
        () => {
          const again = gate.open(h.session, h.project.id, { mode: h.mode, role: h.minimum })
          if (!again.ok) throw new Abort(again.error)
          return again.value
        },
        read,
      ),
    /** What runs by itself waits afterwards for a person to start it again: it may have acted already. */
    async rewind(h: Handle<'manage', 'owner'>, meta: WriteMeta, id: RestorePointId) {
      const startAgain = deps.automation.rewinding(h.project.id)
      try {
        return await deps.backends.whileStopped(h.project.id, () => {
          // Asked again: ending what runs takes a moment.
          const again = gate.open(h.session, h.project.id, { mode: h.mode, role: h.minimum })
          if (!again.ok) throw new Abort(again.error)
          return snapshots.rewind(again.value, meta, id)
        })
      } catch (e) {
        startAgain()
        throw e
      }
    },
    remove: (h: Handle<'manage', 'owner'>, id: string) => snapshots.remove(h, id),
    /**
     * Runs one write with a restore point made just before it, kept only if the write changed something.
     * `wanted`: true for a write that throws content away, or the version of an app that goes live.
     */
    around<T extends { readonly receipt: ChangeReceipt | null }>(
      h: WriteHandle,
      meta: WriteMeta,
      wanted: true | { readonly app: AppVersion; readonly required: boolean },
      write: (point: RestorePointId | null) => T,
    ): T {
      const point =
        wanted === true ? snapshots.before(h, meta.actor) : snapshots.beforePublish(h, meta.actor, wanted.app)
      if (!point && wanted !== true && wanted.required) fail.notAllowed(text.apps.issues.noPoint)
      if (wanted !== true) failpoint('publish.after_point')
      let kept = false
      try {
        const result = write(point?.id ?? null)
        kept = result.receipt !== null
        return result
      } finally {
        if (!kept) point?.drop()
      }
    },
  }

  const viewLinks = createViewLinks({ aina, stores, gate, siteUrl: deps.siteUrl, vault: deps.vault })
  const sharing = createSharing({
    aina,
    stores,
    gate,
    faces,
    issueToken: credentials.issueToken,
    connect: deps.connect,
    mcpUrl: () => `${deps.siteUrl()}/mcp`,
  })

  const appAccess = createAppAccess({ aina, stores, apps: deps.apps })
  const appReach = createAppReach({ aina, stores, apps: deps.apps })

  const notices = createNotices({
    ...{ aina, gate, tables, faces },
    apps: deps.apps,
    connections: deps.appConnections,
    browser: deps.browser.account,
    automation: deps.automation.project,
    opens: (h) => clockOf(h) !== null,
  })

  return {
    project: {
      lifecycle,
      history,
      restorePoints,
      members: sharing.members,
      viewLinks,
      settings: sharing.settings,
      files: deps.files,
      /** Of the people and agents an answer names, as its reader may see them. */
      pictures: (h: Handle) => faces.of(h.session),
      exports: deps.exports,
      drawing: deps.drawing,
      apps: deps.apps,
      appAccess,
      appReach,
      appConnections: deps.appConnections,
      browser: deps.browser.project,
      printing: deps.browser.printing,
      appCalls: deps.appCalls,
      terminal: deps.terminal.project,
      automation: deps.automation.project,
      secrets: deps.secrets.project,
    },
    account: {
      projects,
      sections,
      home,
      calendar,
      calendarFeeds,
      notices,
      usage: deps.usage,
      maps: deps.maps.account,
      about: deps.about,
      push: deps.push.account,
      search,
      me,
      logins,
      profile,
      avatars: deps.avatars,
      personas: deps.personas,
      security,
      securityLog,
      admin,
      members: { candidates: sharing.members.candidates, notices: sharing.members.notices },
      agents: sharing.agents,
      /** Versions that agents put live and the caller, whose projects they are in, has not seen. */
      appNotices: (session: Session) => gate.readable(session).flatMap((h) => deps.apps.notices(h)),
      starters: {
        first: (session: Session) => deps.starters().first(session),
        add: (session: Session, kind: SampleKind) => deps.starters().add(session, kind),
      },
      browser: deps.browser.account,
      terminal: deps.terminal.account,
      backends: deps.backends,
      addresses: deps.addresses,
      secrets: deps.secrets.account,
      settings: deps.settings,
    },
  }
}

export type { AtLeast }
