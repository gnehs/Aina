import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/server'
import type { WriteMeta } from '../changes/committer'
import { listChanges, type UndoResolution, type UndoTarget, undo } from '../changes/history'
import type { AtLeast, ProjectFacts } from '../core/access'
import {
  type Actor,
  type ActorSnapshot,
  actorKey,
  assertSession,
  principalOf,
  type Session,
  type Via,
} from '../core/actor'
import type { ChangeRecord } from '../core/change'
import { fail } from '../core/errors'
import {
  type InviteId,
  type LoginLinkId,
  newId,
  type PasskeyId,
  type ProjectId,
  type RestorePointId,
  type UserId,
} from '../core/ids'
import { canTransition, type ProjectLifecycle } from '../core/lifecycle'
import type { TableResolver } from '../core/table'
import { text } from '../core/text'
import { tokens as bigrams } from '../fts/bigram'
import { searchProjects } from '../fts/search'
import type { Gate, Handle, WriteHandle } from '../gate/gate'
import type { Snapshots } from '../snapshots/engine'
import type { AinaDb, SecurityActor, SecurityEvent, SecurityEventKind } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import { createSharing, type TokenIssuer } from './sharing'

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
  readonly passkeys: {
    readonly rpId: string
    options(account: { userId: UserId; username: string; displayName: string }): Promise<PasskeyCreationOptions>
    /** Verifies a registration for this account and stores the passkey. False when it does not verify. */
    register(userId: UserId, response: unknown, name: string): Promise<boolean>
  } | null
  issueInvite(by: UserId, opts: { username: string | null; isAdmin: boolean }): { token: string; expiresAt: string }
  /** Also writes the link into the account's security record, naming `by`. */
  issueResetLink(by: UserId, userId: UserId): { token: string; expiresAt: string }
  issueToken: TokenIssuer
}

export type ServiceDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly snapshots: Snapshots
  readonly tables: TableResolver
  readonly credentials: CredentialOps
  /** Where people and agents reach this Aina (AINA_ORIGIN, else localhost), without a trailing slash. */
  readonly siteUrl: string
}

export function snapshotOf(aina: AinaDb, actor: Actor): ActorSnapshot {
  const nameOf = (id: string) => aina.user(principalOf(actor))?.name ?? id
  switch (actor.kind) {
    case 'human':
      return { kind: 'human', userId: actor.userId, name: nameOf(actor.userId) }
    case 'agent':
      return {
        kind: 'agent',
        agentId: actor.agentId,
        name: aina.agent(actor.agentId)?.name ?? actor.agentId,
        onBehalfOf: { userId: actor.owner, name: nameOf(actor.owner) },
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
): WriteMeta {
  return {
    action,
    actor: snapshotOf(aina, session.actor),
    actorKey: actorKey(session.actor),
    via: session.via,
    reason: wire.reason ?? null,
    reasonIsClaim: session.actor.kind !== 'human',
    taskId: (wire.task_id ?? null) as WriteMeta['taskId'],
    model: wire.model ?? null,
    dryRun: wire.dry_run ?? false,
  }
}

export function eventRecord(meta: WriteMeta, rev: number, detail: unknown): ChangeRecord {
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
export type DraftInfo = { readonly agentName: string; readonly reason: string | null } | null
export type ProjectSummary = ProjectFacts & { readonly role: string; readonly draft: DraftInfo }

/** Drafts one agent may have open at once (spec §3). */
export const draftLimit = 5

export function createServices(deps: ServiceDeps) {
  const { aina, stores, gate, snapshots, tables, credentials } = deps

  const lifecycle = {
    transition(h: Handle<'manage', 'owner'>, meta: WriteMeta, to: ProjectLifecycle): ProjectFacts {
      const now = aina.project(h.project.id) ?? fail.notFound()
      if (now.flavor === 'notes') fail.notAllowed(text.rules.notesCannotRetire)
      if (!canTransition(now.flavor, now.lifecycle, to))
        fail.notAllowed(text.rules.lifecycleTransition(now.lifecycle, to))
      if (to === 'retired') snapshots.create(h, { kind: 'auto', cause: 'before_retire', by: meta.actor })
      aina.setLifecycle(now.id, to, eventRecord(meta, 0, { from: now.lifecycle, to }))
      stores.drainEvents()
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

    /** An agent retires a draft it created itself (spec §3); a person, any draft they own. */
    retireDraft(h: Handle<'manage', AtLeast<'develop'>>, meta: WriteMeta): ProjectFacts {
      const now = aina.project(h.project.id) ?? fail.notFound()
      const actor = h.session.actor
      const mine =
        now.lifecycle === 'draft' &&
        (actor.kind === 'human' ? h.role === 'owner' : actor.kind === 'agent' && now.createdByAgent === actor.agentId)
      if (!mine) fail.notAllowed(text.rules.draftOnly)
      snapshots.create(h, { kind: 'auto', cause: 'before_retire', by: meta.actor })
      aina.setLifecycle(now.id, 'retired', eventRecord(meta, 0, { from: now.lifecycle, to: 'retired' }))
      stores.drainEvents()
      return aina.project(now.id) ?? fail.notFound()
    },
  }

  const draftOf = (p: ProjectFacts): DraftInfo =>
    p.lifecycle === 'draft' && p.createdByAgent
      ? { agentName: aina.agent(p.createdByAgent)?.name ?? p.createdByAgent, reason: aina.createdReason(p.id) }
      : null

  /** Projects whose names share at least half their bigrams with `name`, among those the session can read. */
  const similarTo = (session: Session, name: string) => {
    const mine = new Set(bigrams(name))
    if (mine.size === 0) return []
    return gate
      .readable(session)
      .map((h) => h.project)
      .filter((p) => {
        const theirs = new Set(bigrams(p.name))
        const shared = [...mine].filter((t) => theirs.has(t)).length
        return theirs.size > 0 && shared / Math.min(mine.size, theirs.size) >= 0.5
      })
  }

  const projects = {
    /** Humans create active projects; agents with the permission create drafts owned by their person. */
    create(
      session: Session,
      meta: WriteMeta,
      input: { name: string; ignoreSimilar?: boolean | undefined },
    ): ProjectFacts {
      assertSession(session)
      const actor = session.actor
      if (actor.kind === 'automation' || (actor.kind === 'agent' && !actor.canCreateProjects)) {
        fail.notAllowed(text.rules.agentCannotCreateProjects)
      }
      if (actor.kind === 'agent') {
        if (aina.draftCountOf(actor.agentId) >= draftLimit) fail.notAllowed(text.rules.draftLimit(draftLimit))
        const similar = input.ignoreSimilar ? [] : similarTo(session, input.name)
        if (similar.length) {
          fail.notAllowed(text.rules.similarProjects(similar.map((p) => `「${p.name}」（${p.id}）`).join('、')))
        }
      }
      const id: ProjectId = newId.project()
      const facts: ProjectFacts = {
        id,
        name: input.name,
        owner: principalOf(actor),
        flavor: 'normal',
        lifecycle: actor.kind === 'agent' ? 'draft' : 'active',
        icon: null,
        createdByAgent: actor.kind === 'agent' ? actor.agentId : null,
      }
      aina.createProject(
        { ...facts, createdReason: actor.kind === 'agent' ? meta.reason : null },
        eventRecord(meta, 0, { name: input.name, lifecycle: facts.lifecycle }),
        'develop',
      )
      stores.drainEvents()
      return facts
    },
    list(session: Session): ProjectSummary[] {
      return gate.readable(session).map((h) => ({ ...h.project, role: h.role, draft: draftOf(h.project) }))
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

  /** An admin acting on someone else's account, for that account's record. */
  const recordByAdmin = (adminId: UserId, target: UserId, kind: SecurityEventKind) => {
    const by: SecurityActor = { kind: 'admin', userId: adminId, name: aina.user(adminId)?.name ?? adminId }
    aina.addSecurityEvent(target, { kind, by, device: null, ip: null, label: null }, new Date().toISOString())
  }

  /** `notice`: a reset the account has not acknowledged yet, shown once after it until dismissed. */
  const me = (session: Session) => {
    const user = aina.user(humanOf(session).userId) ?? fail.notFound()
    const reset = aina.unseenReset(user.id)
    return {
      username: user.username,
      displayName: user.name,
      isAdmin: user.isAdmin,
      timezone: user.timezone,
      notice: reset ? shown(reset) : null,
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
  }

  const profile = {
    update(session: Session, input: { displayName: string; timezone: string }) {
      aina.updateProfile(humanOf(session).userId, { name: input.displayName, timezone: input.timezone })
      return me(session)
    },
  }

  /** How many ways the person could log in with today, not counting one-time links. */
  const loginMethods = (userId: UserId) =>
    aina.passkeysOf(userId).length + (aina.user(userId)?.hasPassword && aina.setting('password_login') === 'on' ? 1 : 0)

  const security = {
    read(session: Session) {
      const user = aina.user(humanOf(session).userId) ?? fail.notFound()
      return {
        hasPassword: user.hasPassword,
        passwordLogin: aina.setting('password_login') === 'on',
        /** null when passkeys cannot be used at this address. */
        rpId: credentials.passkeys?.rpId ?? null,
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
        if (aina.passkeysOf(userId).length === 0) fail.notAllowed(text.rules.lastLoginMethod)
        aina.setPasswordHash(userId, null)
        aina.deleteLoginsOpenedBy(userId, { kind: 'password' }, loginId)
        record(session, 'password_removed')
      })
      return security.read(session)
    },

    passkeyOptions(session: Session) {
      const user = aina.user(humanOf(session).userId) ?? fail.notFound()
      const passkeys = credentials.passkeys ?? fail.notAllowed(text.rules.passkeysUnavailable)
      return passkeys.options({ userId: user.id, username: user.username ?? user.id, displayName: user.name })
    },

    async addPasskey(session: Session, response: unknown) {
      const actor = humanOf(session)
      const passkeys = credentials.passkeys ?? fail.notAllowed(text.rules.passkeysUnavailable)
      const device = aina.loginsOf(actor.userId).find((l) => l.id === actor.loginId)?.device ?? text.auth.unknownDevice
      if (!(await passkeys.register(actor.userId, response, device)))
        fail.notAllowed(text.rules.passkeyRegistrationFailed)
      record(session, 'passkey_added', device)
      return security.read(session)
    },

    /** Also ends the logins this passkey opened on other devices. */
    removePasskey(session: Session, passkeyId: PasskeyId) {
      const { userId, loginId } = humanOf(session)
      aina.transaction(() => {
        const passkey = aina.passkeysOf(userId).find((p) => p.id === passkeyId) ?? fail.notFound()
        if (loginMethods(userId) <= 1) fail.notAllowed(text.rules.lastLoginMethod)
        aina.deletePasskey(userId, passkeyId)
        aina.deleteLoginsOpenedBy(userId, { kind: 'passkey', passkeyId }, loginId)
        record(session, 'passkey_removed', passkey.name)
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
    const user = aina.user(actor.userId)
    return user?.isAdmin && !user.disabled ? actor : fail.notFound()
  }
  const targetOf = (userId: UserId) => aina.user(userId) ?? fail.notFound()

  const admin = {
    users(session: Session) {
      adminOf(session)
      const now = Date.now()
      return {
        users: aina.users().map((u) => ({
          id: u.id,
          username: u.username,
          displayName: u.name,
          isAdmin: u.isAdmin,
          disabled: u.disabled,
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
        if (!target || !aina.revokeLoginLink(linkId, new Date().toISOString())) return fail.notFound()
        recordByAdmin(actor.userId, target, 'reset_link_revoked')
      })
      return {}
    },

    setDisabled(session: Session, userId: UserId, disabled: boolean) {
      const actor = adminOf(session)
      const target = targetOf(userId)
      if (disabled && target.id === actor.userId) fail.notAllowed(text.rules.cannotDisableSelf)
      aina.transaction(() => {
        if (disabled) {
          aina.disableUser(target.id)
          // Logins end now; agent tokens stay but fail while the owner is disabled (auth/session.ts).
          aina.deleteLoginsOf(target.id)
          aina.revokeLinksBy(target.id, new Date().toISOString())
        } else {
          aina.enableUser(target.id)
        }
        recordByAdmin(actor.userId, target.id, disabled ? 'disabled' : 'enabled')
      })
      return {}
    },

    /** Taking admin away also revokes the invites and reset links they made and nobody has used. */
    setAdmin(session: Session, userId: UserId, isAdmin: boolean) {
      const actor = adminOf(session)
      const target = targetOf(userId)
      aina.transaction(() => {
        aina.setAdmin(target.id, isAdmin)
        if (aina.activeAdminCount() === 0) fail.notAllowed(text.rules.lastAdmin)
        if (!isAdmin) aina.revokeLinksBy(target.id, new Date().toISOString())
        if (target.isAdmin !== isAdmin)
          recordByAdmin(actor.userId, target.id, isAdmin ? 'admin_granted' : 'admin_revoked')
      })
      return {}
    },

    settings(session: Session) {
      adminOf(session)
      return { passwordLogin: aina.setting('password_login') === 'on' }
    },

    /**
     * Turning password login off must not lock anyone out: it needs an address passkeys work on, and
     * every enabled account to have a passkey already.
     */
    updateSettings(session: Session, input: { passwordLogin: boolean }) {
      adminOf(session)
      aina.transaction(() => {
        if (!input.passwordLogin) {
          if (!credentials.passkeys) fail.notAllowed(text.rules.passwordOffNeedsPasskeys)
          const without = aina.users().filter((u) => !u.disabled && aina.passkeysOf(u.id).length === 0)
          if (without.length) fail.notAllowed(text.rules.passwordOffWithoutPasskey(without.map((u) => u.name)))
        }
        aina.setSetting('password_login', input.passwordLogin ? 'on' : 'off')
      })
      return admin.settings(session)
    },
  }

  const search = {
    query: (session: Session, query: string, limit: number) => searchProjects(gate.readable(session), query, limit),
  }

  const history = {
    list: (h: Handle, opts: { limit: number; groupId?: string | undefined }) => listChanges(h, opts),
    undo: (h: WriteHandle, meta: WriteMeta, target: UndoTarget, resolutions: readonly UndoResolution[]) =>
      undo(h, meta, tables, target, resolutions),
  }

  const restorePoints = {
    create: (h: Handle<'write', AtLeast<'develop'>>, meta: WriteMeta, name: string | null) =>
      snapshots.create(h, { kind: 'manual', cause: 'manual', name, by: meta.actor }),
    list: (h: Handle) => snapshots.list(h),
    treeAt(h: Handle, id: string) {
      const at = snapshots.readAt(h, id)
      try {
        return at.view.nodes().map((n) => ({ id: n.id, parentId: n.parent_id, kind: n.kind, title: n.title }))
      } finally {
        at.close()
      }
    },
    rewind: (h: Handle<'manage', 'owner'>, meta: WriteMeta, id: RestorePointId) => snapshots.rewind(h, meta, id),
    remove: (h: Handle<'manage', 'owner'>, id: string) => snapshots.remove(h, id),
  }

  const sharing = createSharing({
    aina,
    stores,
    gate,
    issueToken: credentials.issueToken,
    mcpUrl: `${deps.siteUrl}/mcp`,
  })

  return {
    project: { lifecycle, history, restorePoints, members: sharing.members, settings: sharing.settings },
    account: {
      projects,
      search,
      me,
      logins,
      profile,
      security,
      securityLog,
      admin,
      members: { candidates: sharing.members.candidates },
      agents: sharing.agents,
    },
  }
}

export type { AtLeast }
