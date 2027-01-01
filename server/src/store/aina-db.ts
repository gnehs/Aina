import type { AgentAccess, AgentScope, GrantRole, ProjectFacts } from '../core/access'
import type { BrowserLogEntry, BrowserLogKind, BrowserState } from '../core/browse'
import type { BuiltInTool } from '../core/built-in-tools'
import type { ChangeRecord } from '../core/change'
import { fail } from '../core/errors'
import {
  type AgentId,
  type InviteId,
  type LoginId,
  type LoginLinkId,
  newId,
  type PasskeyId,
  type ProjectId,
  type TokenId,
  type UserId,
} from '../core/ids'
import { isLanguage, type Language } from '../core/languages'
import type { ProjectLifecycle } from '../core/lifecycle'
import { createAddressTable } from './addresses'
import { createAppKeyTable } from './app-keys'
import { createAppLoginTable } from './app-logins'
import { createAppNoticeTable } from './app-notices'
import { createAppReachTable } from './app-reach'
import { createAppTables } from './apps'
import { createAutomationTables } from './automation'
import { createAvatarTable } from './avatars'
import { projectRows } from './belongings'
import { createCalendarFeedTable } from './calendar-feeds'
import { createCalendarHiddenTable } from './calendar-hidden'
import { failpoint } from './failpoint'
import { createIdentityTables } from './identities'
import { createMapCacheTable } from './map-cache'
import { createNoticeTables } from './notices'
import { createPersonaTable } from './personas'
import { createPinTables } from './pins'
import { createPushTables } from './push'
import { createSecretTables } from './secrets'
import { createSectionTable } from './sections'
import { createSettingTables } from './settings'
import type { Db } from './sqlite'
import { createTerminalTables } from './terminal'
import { createViewLinkTable } from './view-links'

export type DisabledBy = 'admin' | 'idp'
export type UserFacts = {
  readonly id: UserId
  /** The login handle, lowercase. */
  readonly username: string
  /** Display name. */
  readonly name: string
  readonly isAdmin: boolean
  readonly disabled: boolean
  /** Who disabled it, null when enabled. The identity service may only lift its own. */
  readonly disabledBy: DisabledBy | null
  /** IANA time zone, for example Asia/Taipei. */
  readonly timezone: string
  /** null: never chosen (docs/decisions/59). */
  readonly language: Language | null
  readonly hasPassword: boolean
  readonly createdAt: string
}
export type LoginFacts = {
  readonly id: LoginId
  readonly userId: UserId
  readonly device: string
  readonly ip: string | null
  /** What opened it. */
  readonly method: LoginMethod['kind']
  readonly createdAt: string
  readonly lastUsedAt: string
  readonly expiresAt: string
}
export type LoginLinkFacts = {
  readonly id: LoginLinkId
  readonly purpose: string
  readonly userId: UserId | null
  /** The admin who made it; null when a server command did. */
  readonly createdBy: UserId | null
  readonly createdAt: string
  readonly expiresAt: string
  readonly used: boolean
  readonly revoked: boolean
}

export type SecurityEventKind =
  | 'reset_link_created'
  | 'reset_link_revoked'
  | 'reset_completed'
  | 'password_set'
  | 'password_removed'
  | 'passkey_added'
  | 'passkey_removed'
  | 'sso_linked'
  | 'sso_unlinked'
  | 'disabled'
  | 'enabled'
  | 'admin_granted'
  | 'admin_revoked'
  | 'project_deleted'

/**
 * Who did it: the account itself, an admin (named as they were then), a server command, or the
 * identity service (SCIM, or the admin group at an SSO login), by its configured name.
 */
export type SecurityActor =
  | { readonly kind: 'self' }
  | { readonly kind: 'admin'; readonly userId: UserId; readonly name: string }
  | { readonly kind: 'server' }
  | { readonly kind: 'idp'; readonly name: string }

/** One line of an account's own security record. Only ever added; nothing changes or removes one. */
export type SecurityEvent = {
  /** Increases with each event, so it orders them and keys them. */
  readonly id: number
  readonly kind: SecurityEventKind
  readonly by: SecurityActor
  /** The browser that did it, when one did. */
  readonly device: string | null
  readonly ip: string | null
  /** A passkey's name, the account name at the identity service, or the name a deleted project had. */
  readonly label: string | null
  readonly at: string
}
export type AgentFacts = {
  readonly id: AgentId
  readonly owner: UserId
  readonly name: string
  /** Where it runs, in its own words. null when it never said: made by hand. */
  readonly system: string | null
  readonly canCreateProjects: boolean
  /** Whether it may use its person's browser, in the projects it may change. */
  readonly canBrowse: boolean
  readonly projectScope: AgentScope
  /** Whether it was ever kept to some projects, so that there is a list to go back to. */
  readonly hasProjectList: boolean
  readonly revoked: boolean
  readonly createdAt: string
}
type AgentRow = {
  id: string
  owner_id: string
  name: string
  system: string | null
  can_create_projects: number
  can_browse: number
  project_scope: AgentScope
  has_project_list: number
  revoked_at: string | null
  created_at: string
}
const agentCols = [
  'id',
  'owner_id',
  'name',
  'system',
  'can_create_projects',
  'can_browse',
  'project_scope',
  'has_project_list',
  'revoked_at',
  'created_at',
]
  .map((c) => `agents.${c}`)
  .join(', ')
/** Kept to some projects, only what was chosen for those on its list counts. */
const choicesOf = `SELECT project_id AS projectId, access FROM agent_projects JOIN agents ON agents.id = agent_id
  WHERE agent_id = ? AND (project_scope = 'all' OR listed = 1)`
const toAgent = (r: AgentRow): AgentFacts => ({
  id: r.id as AgentId,
  owner: r.owner_id as UserId,
  name: r.name,
  system: r.system,
  canCreateProjects: r.can_create_projects === 1,
  canBrowse: r.can_browse === 1,
  projectScope: r.project_scope,
  hasProjectList: r.has_project_list === 1,
  revoked: r.revoked_at !== null,
  createdAt: r.created_at,
})

export type TokenFacts = {
  readonly id: TokenId
  readonly agentId: AgentId
  readonly name: string | null
  readonly projects: 'all' | readonly ProjectId[]
  readonly expiresAt: string | null
  readonly revoked: boolean
  readonly createdAt: string
  readonly lastUsedAt: string | null
  readonly lastUsedFrom: string | null
}
type TokenRow = {
  id: string
  agent_id: string
  name: string | null
  expires_at: string | null
  revoked_at: string | null
  project_scope: 'all' | 'listed'
  created_at: string
  last_used_at: string | null
  last_used_from: string | null
  /** Comma-separated project ids, null when there are none. */
  scoped: string | null
}
const tokenCols = `id, agent_id, name, expires_at, revoked_at, project_scope, created_at, last_used_at, last_used_from,
  (SELECT group_concat(project_id) FROM token_projects WHERE token_id = tokens.id) AS scoped`
const toToken = (r: TokenRow): TokenFacts => ({
  id: r.id as TokenId,
  agentId: r.agent_id as AgentId,
  name: r.name,
  projects: r.project_scope === 'all' ? 'all' : (r.scoped?.split(',') ?? []).map((p) => p as ProjectId),
  expiresAt: r.expires_at,
  revoked: r.revoked_at !== null,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  lastUsedFrom: r.last_used_from,
})

type UserRow = {
  id: string
  username: string
  name: string
  is_admin: number
  disabled_at: string | null
  disabled_by: DisabledBy | null
  timezone: string
  language: string | null
  has_password: number
  created_at: string
}
const userCols =
  'id, username, name, is_admin, disabled_at, disabled_by, timezone, language, password_hash IS NOT NULL AS has_password, created_at'
const toUser = (r: UserRow): UserFacts => ({
  id: r.id as UserId,
  username: r.username,
  name: r.name,
  isAdmin: r.is_admin === 1,
  disabled: r.disabled_at !== null,
  disabledBy: r.disabled_by,
  timezone: r.timezone,
  language: isLanguage(r.language) ? r.language : null,
  hasPassword: r.has_password === 1,
  createdAt: r.created_at,
})

export type PasskeyFacts = {
  readonly id: PasskeyId
  readonly userId: UserId
  /** base64url, as the browser reports it. */
  readonly credentialId: string
  /** COSE public key, base64url. */
  readonly publicKey: string
  readonly counter: number
  readonly transports: readonly string[]
  readonly name: string
  readonly createdAt: string
  readonly lastUsedAt: string | null
}
type PasskeyRow = {
  id: string
  user_id: string
  credential_id: string
  public_key: string
  counter: number
  transports: string
  name: string
  created_at: string
  last_used_at: string | null
}
const passkeyCols = 'id, user_id, credential_id, public_key, counter, transports, name, created_at, last_used_at'
const toPasskey = (r: PasskeyRow): PasskeyFacts => ({
  id: r.id as PasskeyId,
  userId: r.user_id as UserId,
  credentialId: r.credential_id,
  publicKey: r.public_key,
  counter: r.counter,
  transports: JSON.parse(r.transports) as string[],
  name: r.name,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
})

export type ChallengePurpose = 'login' | 'register' | 'invite' | 'reset'
export type ChallengeFacts = {
  readonly purpose: ChallengePurpose
  readonly userId: UserId | null
  readonly payload: string | null
  readonly expiresAt: string
}

export type InviteFacts = {
  readonly id: InviteId
  readonly username: string | null
  readonly isAdmin: boolean
  readonly createdBy: UserId
  readonly expiresAt: string
  readonly used: boolean
  readonly revoked: boolean
  readonly createdAt: string
}
type InviteRow = {
  id: string
  username: string | null
  is_admin: number
  created_by: string
  expires_at: string
  used_at: string | null
  revoked_at: string | null
  created_at: string
}
const inviteCols = 'id, username, is_admin, created_by, expires_at, used_at, revoked_at, created_at'
const toInvite = (r: InviteRow): InviteFacts => ({
  id: r.id as InviteId,
  username: r.username,
  isAdmin: r.is_admin === 1,
  createdBy: r.created_by as UserId,
  expiresAt: r.expires_at,
  used: r.used_at !== null,
  revoked: r.revoked_at !== null,
  createdAt: r.created_at,
})

/** Site-wide settings and their values when no row exists. */
export const siteSettingDefaults = {
  password_login: 'on',
  /** The issuer that SSO-only login was turned on for, or ''. It applies only while that issuer is configured. */
  sso_only: '',
} as const
export type SiteSetting = keyof typeof siteSettingDefaults

/** What opened a login. Removing a password, a passkey or the SSO link ends the logins it opened. */
export type LoginMethod =
  | { readonly kind: 'password' }
  | { readonly kind: 'passkey'; readonly passkeyId: PasskeyId }
  | { readonly kind: 'link' }
  | { readonly kind: 'sso' }

type LinkRow = {
  id: string
  purpose: string
  user_id: string | null
  created_by: string | null
  created_at: string
  expires_at: string
  used_at: string | null
  revoked_at: string | null
}
const linkCols = 'id, purpose, user_id, created_by, created_at, expires_at, used_at, revoked_at'
const toLink = (r: LinkRow): LoginLinkFacts => ({
  id: r.id as LoginLinkId,
  purpose: r.purpose,
  userId: r.user_id as UserId | null,
  createdBy: r.created_by as UserId | null,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  used: r.used_at !== null,
  revoked: r.revoked_at !== null,
})

type EventRow = {
  id: number
  kind: SecurityEventKind
  by_kind: SecurityActor['kind']
  by_user: string | null
  by_name: string | null
  device: string | null
  ip: string | null
  label: string | null
  at: string
}
const eventCols = 'id, kind, by_kind, by_user, by_name, device, ip, label, at'
const toActor = (r: EventRow): SecurityActor => {
  if (r.by_kind === 'admin' && r.by_user)
    return { kind: 'admin', userId: r.by_user as UserId, name: r.by_name ?? r.by_user }
  if (r.by_kind === 'idp') return { kind: 'idp', name: r.by_name ?? 'SSO' }
  return { kind: r.by_kind === 'server' ? 'server' : 'self' }
}
const toEvent = (r: EventRow): SecurityEvent => ({
  id: r.id,
  kind: r.kind,
  by: toActor(r),
  device: r.device,
  ip: r.ip,
  label: r.label,
  at: r.at,
})

type LoginRow = {
  id: string
  user_id: string
  device: string
  ip: string | null
  method: LoginMethod['kind']
  created_at: string
  last_used_at: string
  expires_at: string
}
const loginCols = 'id, user_id, device, ip, method, created_at, last_used_at, expires_at'
const toLogin = (r: LoginRow): LoginFacts => ({
  id: r.id as LoginId,
  userId: r.user_id as UserId,
  device: r.device,
  ip: r.ip,
  method: r.method,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  expiresAt: r.expires_at,
})

type ProjectRow = {
  id: string
  name: string
  owner_id: string
  lifecycle: ProjectLifecycle
  icon: string | null
  created_by_agent: string | null
  member_agents: number
  apps_live_from: string | null
}
const projectCols = 'id, name, owner_id, lifecycle, icon, created_by_agent, member_agents, apps_live_from'

const now = () => new Date().toISOString()

/**
 * Typed access to aina.db. Rows become domain types here and nowhere else. Every platform change that
 * touches a project (create, retire, reactivate) writes its log event into event_outbox in the same
 * transaction; store/outbox.ts moves it to that project's log.db.
 */
const browserLogKept = 500

export function createAinaDb(db: Db) {
  const toFacts = (r: ProjectRow): ProjectFacts => ({
    id: r.id as ProjectId,
    name: r.name,
    owner: r.owner_id as UserId,
    lifecycle: r.lifecycle,
    icon: r.icon,
    createdByAgent: r.created_by_agent as AgentId | null,
    memberAgents: r.member_agents === 1,
    appsLiveFrom: r.apps_live_from,
  })

  /**
   * Candidates only: decide() still runs on each. Owned plus joined, in the person's own order: those
   * they placed first, then the others oldest first, so a new project comes last.
   */
  const projectIdsFor = (user: UserId): ProjectId[] =>
    db
      .all<{ id: ProjectId }>(
        `SELECT mine.id FROM (SELECT id FROM projects WHERE owner_id = ?1
           UNION SELECT project_id AS id FROM members WHERE user_id = ?1) AS mine
         LEFT JOIN project_places AS placed ON placed.user_id = ?1 AND placed.project_id = mine.id
         ORDER BY placed.place IS NULL, placed.place, mine.id`,
        [user],
      )
      .map((r) => r.id)

  /** Refused for a project deleted while the caller was waiting: its event would stay here for good. */
  const queueEvent = (project: ProjectId, event: ChangeRecord) => {
    if (!db.get('SELECT 1 AS x FROM projects WHERE id = ?', [project])) fail.notFound()
    db.run('INSERT INTO event_outbox (id, project_id, body) VALUES (?, ?, ?)', [
      event.id,
      project,
      JSON.stringify(event),
    ])
  }

  /** One transaction, joining the caller's when one is already open. */
  const transaction = <T>(fn: () => T): T => (db.inTransaction ? fn() : db.tx(fn))

  const writeOrder = (user: UserId, order: readonly ProjectId[]) =>
    order.forEach((id, place) => {
      db.run(
        `INSERT INTO project_places (user_id, project_id, place) VALUES (?, ?, ?)
         ON CONFLICT (user_id, project_id) DO UPDATE SET place = excluded.place`,
        [user, id, place],
      )
    })
  const sections = createSectionTable(db, (user) => writeOrder(user, projectIdsFor(user)))

  const avatars = createAvatarTable(db)
  const personas = createPersonaTable(db)

  return {
    db,
    transaction,
    avatars,
    personas,
    /** SSO links, and the directory an identity service keeps over SCIM (store/identities.ts). */
    ...createIdentityTables(db, transaction),
    /** Where agent-made web pages are opened, and who is using them (store/apps.ts). */
    apps: createAppTables(db),
    /** Which addresses each app may reach (store/app-reach.ts). */
    appReach: createAppReachTable(db),
    /** Versions that agents put live and owners have not seen yet (store/app-notices.ts). */
    appNotices: createAppNoticeTable(db),
    /** The keys people pasted for apps' connections (store/app-keys.ts). */
    appKeys: createAppKeyTable(db),
    appLogins: createAppLoginTable(db),
    addresses: createAddressTable(db),
    mapCache: createMapCacheTable(db),
    terminal: createTerminalTables(db),
    /** Schedules, webhooks and their runs (store/automation.ts), and the sealed keys they send (store/secrets.ts). */
    automation: createAutomationTables(db),
    /** Who is told of what while away, and on which browsers (store/push.ts). */
    push: createPushTables(db),
    secrets: createSecretTables(db),
    viewLinks: createViewLinkTable(db),
    /** Each person's own groups of projects in the sidebar (store/sections.ts). */
    sections,
    /** What each person turned off on their calendars (store/calendar-hidden.ts). */
    calendarHidden: createCalendarHiddenTable(db),
    /** The calendar subscriptions that are on (store/calendar-feeds.ts). */
    calendarFeeds: createCalendarFeedTable(db),
    /** What each person has seen of their notifications (store/notices.ts). */
    notices: createNoticeTables(db),
    /** The pages each person pinned to their home page (store/pins.ts). */
    pins: createPinTables(db),
    settings: createSettingTables(db),

    /** Whether this account has had its sample projects, and which are being filled right now. */
    starterState(id: UserId): { given: boolean; building: ProjectId[] } {
      const row = db.get<{ starter_given: number; starter_building: string }>(
        'SELECT starter_given, starter_building FROM users WHERE id = ?',
        [id],
      )
      return {
        given: row?.starter_given === 1,
        building: JSON.parse(row?.starter_building ?? '[]') as ProjectId[],
      }
    },

    /** `given` is never taken back. */
    setStarterState(id: UserId, building: readonly ProjectId[], given = false): void {
      db.run('UPDATE users SET starter_building = ?, starter_given = max(starter_given, ?) WHERE id = ?', [
        JSON.stringify(building),
        given ? 1 : 0,
        id,
      ])
    },

    /** `id` is given when a passkey ceremony had to name the account before it existed. */
    createUser(input: {
      id?: UserId
      username: string
      name: string
      isAdmin?: boolean
      timezone?: string
      passwordHash?: string
    }): UserId {
      const id = input.id ?? newId.user()
      db.run(
        'INSERT INTO users (id, username, name, is_admin, timezone, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          input.username,
          input.name,
          input.isAdmin ? 1 : 0,
          input.timezone ?? 'UTC',
          input.passwordHash ?? null,
          now(),
        ],
      )
      return id
    },

    /** An admin's word outlasts the identity service's, so it takes over an account that one disabled. */
    disableUser(id: UserId, by: DisabledBy = 'admin'): void {
      db.run(
        `UPDATE users SET disabled_at = COALESCE(disabled_at, ?), disabled_by = ?
         WHERE id = ? AND (disabled_at IS NULL OR ? = 'admin')`,
        [now(), by, id, by],
      )
    },

    enableUser(id: UserId): void {
      db.run('UPDATE users SET disabled_at = NULL, disabled_by = NULL WHERE id = ?', [id])
    },

    setAdmin(id: UserId, isAdmin: boolean): void {
      db.run('UPDATE users SET is_admin = ? WHERE id = ?', [isAdmin ? 1 : 0, id])
    },

    /** Admins whose account is not disabled, `without` one account. */
    activeAdminCount(without: UserId | null = null): number {
      const r = db.get<{ n: number }>(
        'SELECT count(*) AS n FROM users WHERE is_admin = 1 AND disabled_at IS NULL AND id IS NOT ?',
        [without],
      )
      return r?.n ?? 0
    },

    /** Oldest first. */
    users(): UserFacts[] {
      return db.all<UserRow>(`SELECT ${userCols} FROM users ORDER BY created_at, id`).map(toUser)
    },

    updateProfile(id: UserId, profile: { name: string; timezone: string; language: Language | null }): void {
      const { name, timezone, language } = profile
      db.run('UPDATE users SET name = ?, timezone = ?, language = ? WHERE id = ?', [name, timezone, language, id])
    },

    /** The argon2id hash, or null when the account has no password. */
    passwordHash(id: UserId): string | null {
      return db.get<{ h: string | null }>('SELECT password_hash AS h FROM users WHERE id = ?', [id])?.h ?? null
    },

    setPasswordHash(id: UserId, hash: string | null): void {
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, id])
    },

    /** Ends every login of the user. Returns how many ended. */
    deleteLoginsOf(userId: UserId): number {
      return db.run('DELETE FROM logins WHERE user_id = ?', [userId]).changes
    },

    insertPasskey(input: {
      userId: UserId
      credentialId: string
      publicKey: string
      counter: number
      transports: readonly string[]
      deviceType: 'singleDevice' | 'multiDevice'
      backedUp: boolean
      name: string
      at: string
    }): PasskeyId {
      const id = newId.passkey()
      db.run(
        `INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.userId,
          input.credentialId,
          input.publicKey,
          input.counter,
          JSON.stringify(input.transports),
          input.deviceType,
          input.backedUp ? 1 : 0,
          input.name,
          input.at,
        ],
      )
      return id
    },

    /** Oldest first. */
    passkeysOf(userId: UserId): PasskeyFacts[] {
      return db
        .all<PasskeyRow>(`SELECT ${passkeyCols} FROM passkeys WHERE user_id = ? ORDER BY created_at, id`, [userId])
        .map(toPasskey)
    },

    passkeyByCredentialId(credentialId: string): PasskeyFacts | null {
      const r = db.get<PasskeyRow>(`SELECT ${passkeyCols} FROM passkeys WHERE credential_id = ?`, [credentialId])
      return r ? toPasskey(r) : null
    },

    touchPasskey(id: PasskeyId, counter: number, at: string): void {
      db.run('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?', [counter, at, id])
    },

    /** False when the user has no such passkey. */
    renamePasskey(userId: UserId, id: PasskeyId, name: string): boolean {
      return db.run('UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?', [name, id, userId]).changes === 1
    },

    /** Removes one of the user's passkeys. False when the user has no such passkey. */
    deletePasskey(userId: UserId, id: PasskeyId): boolean {
      return db.run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', [id, userId]).changes === 1
    },

    insertChallenge(input: {
      hash: string
      purpose: ChallengePurpose
      userId: UserId | null
      payload: string | null
      expiresAt: string
      now: string
    }): void {
      transaction(() => {
        db.run('DELETE FROM passkey_challenges WHERE expires_at <= ?', [input.now])
        db.run('INSERT INTO passkey_challenges (hash, purpose, user_id, payload, expires_at) VALUES (?, ?, ?, ?, ?)', [
          input.hash,
          input.purpose,
          input.userId,
          input.payload,
          input.expiresAt,
        ])
      })
    },

    /** Removes and returns a challenge: each one is good for a single verification attempt. */
    takeChallenge(hash: string): ChallengeFacts | null {
      const r = db.get<{
        purpose: ChallengePurpose
        user_id: string | null
        payload: string | null
        expires_at: string
      }>('DELETE FROM passkey_challenges WHERE hash = ? RETURNING purpose, user_id, payload, expires_at', [hash])
      return r
        ? { purpose: r.purpose, userId: r.user_id as UserId | null, payload: r.payload, expiresAt: r.expires_at }
        : null
    },

    insertKnownDevice(input: { hash: string; userId: UserId; at: string }): void {
      db.run('INSERT INTO known_devices (hash, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?)', [
        input.hash,
        input.userId,
        input.at,
        input.at,
      ])
    },

    /** The account a device token belongs to, if it was used since `since`. */
    knownDeviceUser(hash: string, since: string): UserId | null {
      const r = db.get<{ user_id: string }>('SELECT user_id FROM known_devices WHERE hash = ? AND last_used_at > ?', [
        hash,
        since,
      ])
      return r ? (r.user_id as UserId) : null
    },

    touchKnownDevice(hash: string, at: string): void {
      db.run('UPDATE known_devices SET last_used_at = ? WHERE hash = ?', [at, hash])
    },

    /** Forgets every device of the account, and any device unused since `staleBefore`. */
    forgetDevices(userId: UserId | null, staleBefore: string): void {
      db.run('DELETE FROM known_devices WHERE user_id = ? OR last_used_at <= ?', [userId, staleBefore])
    },

    /** The named server key, made by `make` the first time it is asked for. */
    serverKey(name: string, make: () => string): string {
      const read = () => db.get<{ value: string }>('SELECT value FROM server_keys WHERE name = ?', [name])?.value
      const found = read()
      if (found !== undefined) return found
      db.run('INSERT OR IGNORE INTO server_keys (name, value) VALUES (?, ?)', [name, make()])
      const made = read()
      if (made === undefined) throw new Error(`serverKey: ${name} missing after insert`)
      return made
    },

    /** Records a challenge as used. False when it already was. */
    spendChallenge(hash: string, expiresAt: string, now: string): boolean {
      return transaction(() => {
        db.run('DELETE FROM spent_challenges WHERE expires_at <= ?', [now])
        return (
          db.run('INSERT OR IGNORE INTO spent_challenges (hash, expires_at) VALUES (?, ?)', [hash, expiresAt])
            .changes === 1
        )
      })
    },

    insertInvite(input: {
      hash: string
      username: string | null
      isAdmin: boolean
      createdBy: UserId
      at: string
      expiresAt: string
    }): InviteId {
      const id = newId.invite()
      db.run(
        'INSERT INTO invites (id, hash, username, is_admin, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, input.hash, input.username, input.isAdmin ? 1 : 0, input.createdBy, input.expiresAt, input.at],
      )
      return id
    },

    inviteByHash(hash: string): InviteFacts | null {
      const r = db.get<InviteRow>(`SELECT ${inviteCols} FROM invites WHERE hash = ?`, [hash])
      return r ? toInvite(r) : null
    },

    /** Unused and unrevoked invites, newest first. Expired ones are included; the caller shows them as such. */
    openInvites(): InviteFacts[] {
      return db
        .all<InviteRow>(
          `SELECT ${inviteCols} FROM invites WHERE used_at IS NULL AND revoked_at IS NULL ORDER BY created_at DESC, id DESC`,
        )
        .map(toInvite)
    },

    /** Marks an invite used by the new account. False when it already was used or revoked. */
    useInvite(id: InviteId, userId: UserId, at: string): boolean {
      return (
        db.run('UPDATE invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL', [
          at,
          userId,
          id,
        ]).changes === 1
      )
    },

    /** Counts one "name taken" answer; the answer that reaches `limit` also revokes the invite. */
    countTakenAnswer(id: InviteId, limit: number, at: string): void {
      db.run('UPDATE invites SET taken_answers = taken_answers + 1 WHERE id = ?', [id])
      db.run('UPDATE invites SET revoked_at = ? WHERE id = ? AND taken_answers >= ? AND revoked_at IS NULL', [
        at,
        id,
        limit,
      ])
    },

    revokeInvite(id: InviteId, at: string): boolean {
      return (
        db.run('UPDATE invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL', [at, id])
          .changes === 1
      )
    },

    setting(key: SiteSetting): string {
      return (
        db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key])?.value ?? siteSettingDefaults[key]
      )
    },

    setSetting(key: SiteSetting, value: string): void {
      db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
        key,
        value,
      ])
    },

    user(id: UserId): UserFacts | null {
      const r = db.get<UserRow>(`SELECT ${userCols} FROM users WHERE id = ?`, [id])
      return r ? toUser(r) : null
    },

    userByUsername(username: string): UserFacts | null {
      const r = db.get<UserRow>(`SELECT ${userCols} FROM users WHERE username = ?`, [username])
      return r ? toUser(r) : null
    },

    userCount(): number {
      return db.get<{ n: number }>('SELECT count(*) AS n FROM users')?.n ?? 0
    },

    insertLogin(input: {
      userId: UserId
      hash: string
      device: string
      ip: string | null
      method: LoginMethod
      at: string
      expiresAt: string
    }): LoginId {
      const id = newId.login()
      db.run(
        `INSERT INTO logins (id, user_id, hash, device, ip, method, passkey_id, created_at, last_used_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.userId,
          input.hash,
          input.device,
          input.ip,
          input.method.kind,
          input.method.kind === 'passkey' ? input.method.passkeyId : null,
          input.at,
          input.at,
          input.expiresAt,
        ],
      )
      return id
    },

    /** Ends the account's logins that `method` opened, except `keep`. Returns how many ended. */
    deleteLoginsOpenedBy(userId: UserId, method: Exclude<LoginMethod, { kind: 'link' }>, keep: LoginId): number {
      const passkeyId = method.kind === 'passkey' ? method.passkeyId : null
      return db.run('DELETE FROM logins WHERE user_id = ? AND id != ? AND method = ? AND passkey_id IS ?', [
        userId,
        keep,
        method.kind,
        passkeyId,
      ]).changes
    },

    loginByHash(hash: string): LoginFacts | null {
      const r = db.get<LoginRow>(`SELECT ${loginCols} FROM logins WHERE hash = ?`, [hash])
      return r ? toLogin(r) : null
    },

    /** Newest first. */
    loginsOf(userId: UserId): LoginFacts[] {
      return db
        .all<LoginRow>(`SELECT ${loginCols} FROM logins WHERE user_id = ? ORDER BY last_used_at DESC, id DESC`, [
          userId,
        ])
        .map(toLogin)
    },

    touchLogin(id: LoginId, at: string): void {
      db.run('UPDATE logins SET last_used_at = ? WHERE id = ?', [at, id])
    },

    deleteLogin(id: LoginId): void {
      db.run('DELETE FROM logins WHERE id = ?', [id])
    },

    /** Ends every login of the user except `keep`. Returns how many ended. */
    deleteOtherLogins(userId: UserId, keep: LoginId): number {
      return db.run('DELETE FROM logins WHERE user_id = ? AND id != ?', [userId, keep]).changes
    },

    insertLoginLink(input: {
      purpose: string
      userId: UserId | null
      createdBy: UserId | null
      hash: string
      at: string
      expiresAt: string
    }) {
      const id = newId.loginLink()
      db.run(
        'INSERT INTO login_links (id, purpose, user_id, created_by, hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, input.purpose, input.userId, input.createdBy, input.hash, input.expiresAt, input.at],
      )
      return id
    },

    /** Reset links not yet used, revoked or expired, newest first. */
    openResetLinks(now: string): LoginLinkFacts[] {
      return db
        .all<LinkRow>(
          `SELECT ${linkCols} FROM login_links WHERE purpose = 'reset' AND used_at IS NULL AND revoked_at IS NULL
           AND expires_at > ? ORDER BY created_at DESC, id DESC`,
          [now],
        )
        .map(toLink)
    },

    loginLink(id: LoginLinkId): LoginLinkFacts | null {
      const r = db.get<LinkRow>(`SELECT ${linkCols} FROM login_links WHERE id = ?`, [id])
      return r ? toLink(r) : null
    },

    /** False when the link was already used or revoked. */
    revokeLoginLink(id: LoginLinkId, at: string): boolean {
      return (
        db.run('UPDATE login_links SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL', [
          at,
          id,
        ]).changes === 1
      )
    },

    /** Revokes every unused reset and login link that opens this account. */
    revokeLinksFor(userId: UserId, at: string): void {
      db.run('UPDATE login_links SET revoked_at = ? WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL', [
        at,
        userId,
      ])
    },

    /** Revokes every unused invite and reset link `userId` made. */
    revokeLinksBy(userId: UserId, at: string): void {
      db.run('UPDATE login_links SET revoked_at = ? WHERE created_by = ? AND used_at IS NULL AND revoked_at IS NULL', [
        at,
        userId,
      ])
      db.run('UPDATE invites SET revoked_at = ? WHERE created_by = ? AND used_at IS NULL AND revoked_at IS NULL', [
        at,
        userId,
      ])
    },

    deletePasskeysOf(userId: UserId): void {
      db.run('DELETE FROM passkeys WHERE user_id = ?', [userId])
    },

    addSecurityEvent(userId: UserId, event: Omit<SecurityEvent, 'id' | 'at'>, at: string): void {
      const by = event.by
      db.run(
        `INSERT INTO security_events (user_id, kind, by_kind, by_user, by_name, device, ip, label, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          event.kind,
          by.kind,
          by.kind === 'admin' ? by.userId : null,
          by.kind === 'admin' || by.kind === 'idp' ? by.name : null,
          event.device,
          event.ip,
          event.label,
          at,
        ],
      )
    },

    /** The account's record, newest first. */
    securityEvents(userId: UserId, limit: number): SecurityEvent[] {
      return db
        .all<EventRow>(`SELECT ${eventCols} FROM security_events WHERE user_id = ? ORDER BY id DESC LIMIT ?`, [
          userId,
          limit,
        ])
        .map(toEvent)
    },

    /** The latest completed reset the account has not acknowledged, or null. */
    unseenReset(userId: UserId): SecurityEvent | null {
      const r = db.get<EventRow>(
        `SELECT ${eventCols} FROM security_events WHERE user_id = ? AND kind = 'reset_completed' AND seen_at IS NULL
         ORDER BY id DESC LIMIT 1`,
        [userId],
      )
      return r ? toEvent(r) : null
    },

    markResetsSeen(userId: UserId, at: string): void {
      db.run(
        "UPDATE security_events SET seen_at = ? WHERE user_id = ? AND kind = 'reset_completed' AND seen_at IS NULL",
        [at, userId],
      )
    },

    loginLinkByHash(hash: string): LoginLinkFacts | null {
      const r = db.get<LinkRow>(`SELECT ${linkCols} FROM login_links WHERE hash = ?`, [hash])
      return r ? toLink(r) : null
    },

    /** Marks a link used. False when it already was: a link works once, even across processes. */
    useLoginLink(id: LoginLinkId, at: string): boolean {
      return db.run('UPDATE login_links SET used_at = ? WHERE id = ? AND used_at IS NULL', [at, id]).changes === 1
    },

    /** It may use the browser and create projects until its person says otherwise (updateAgent). */
    createAgent(input: { owner: UserId; name: string }): AgentId {
      const id = newId.agent()
      db.run(
        'INSERT INTO agents (id, owner_id, name, can_create_projects, can_browse, created_at) VALUES (?, ?, ?, 1, 1, ?)',
        [id, input.owner, input.name, now()],
      )
      return id
    },

    agent(id: AgentId): AgentFacts | null {
      const r = db.get<AgentRow>(`SELECT ${agentCols} FROM agents WHERE id = ?`, [id])
      return r ? toAgent(r) : null
    },

    insertToken(input: {
      agentId: AgentId
      hash: string
      name: string | null
      projects: 'all' | readonly ProjectId[]
      expiresAt: string | null
    }): TokenId {
      const id = newId.token()
      db.tx(() => {
        db.run(
          'INSERT INTO tokens (id, agent_id, hash, name, expires_at, project_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            id,
            input.agentId,
            input.hash,
            input.name,
            input.expiresAt,
            input.projects === 'all' ? 'all' : 'listed',
            now(),
          ],
        )
        if (input.projects !== 'all') {
          for (const p of input.projects)
            db.run('INSERT INTO token_projects (token_id, project_id) VALUES (?, ?)', [id, p])
        }
      })
      return id
    },

    revokeToken(id: TokenId): void {
      db.run('UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [now(), id])
    },

    tokenByHash(hash: string): TokenFacts | null {
      const r = db.get<TokenRow>(`SELECT ${tokenCols} FROM tokens WHERE hash = ?`, [hash])
      return r ? toToken(r) : null
    },

    project(id: ProjectId): ProjectFacts | null {
      const r = db.get<ProjectRow>(`SELECT ${projectCols} FROM projects WHERE id = ?`, [id])
      return r ? toFacts(r) : null
    },

    /** The role a member was given. null for anyone else, the owner included. */
    grant(user: UserId, project: ProjectId): GrantRole | null {
      const r = db.get<{ role: GrantRole }>('SELECT role FROM members WHERE user_id = ? AND project_id = ?', [
        user,
        project,
      ])
      return r?.role ?? null
    },

    setGrant(user: UserId, project: ProjectId, role: GrantRole, grantedBy: string): void {
      db.run(
        `INSERT INTO members (user_id, project_id, role, granted_by, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, project_id) DO UPDATE SET role = excluded.role`,
        [user, project, role, grantedBy, now()],
      )
    },

    /** What this person lets agents do in the project. */
    agentAccess(user: UserId, project: ProjectId): AgentAccess {
      const r = db.get<{ access: AgentAccess }>(
        'SELECT access FROM agent_access WHERE user_id = ? AND project_id = ?',
        [user, project],
      )
      return r?.access ?? 'write'
    },

    setAgentAccess(user: UserId, project: ProjectId, access: AgentAccess): void {
      if (access === 'write') {
        db.run('DELETE FROM agent_access WHERE user_id = ? AND project_id = ?', [user, project])
        return
      }
      db.run(
        `INSERT INTO agent_access (user_id, project_id, access, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, project_id) DO UPDATE SET access = excluded.access, at = excluded.at`,
        [user, project, access, now()],
      )
    },

    setAgentScope(agent: AgentId, scope: AgentScope): void {
      const listed = scope === 'listed' ? 1 : 0
      db.run('UPDATE agents SET project_scope = ?, has_project_list = max(has_project_list, ?) WHERE id = ?', [
        scope,
        listed,
        agent,
      ])
    },

    /** Puts the projects on the agent's list. What was chosen for one of them stays. */
    listProjects(agent: AgentId, projects: readonly ProjectId[]): void {
      for (const project of projects) {
        db.run(
          `INSERT INTO agent_projects (agent_id, project_id, access, listed, at) VALUES (?, ?, 'write', 1, ?)
           ON CONFLICT (agent_id, project_id) DO UPDATE SET listed = 1`,
          [agent, project, now()],
        )
      }
    },

    /** What its person chose for this agent in this project, as far as it counts in its scope; null when nothing. */
    agentProject(agent: AgentId, project: ProjectId): AgentAccess | null {
      const r = db.get<{ access: AgentAccess }>(`${choicesOf} AND project_id = ?`, [agent, project])
      return r?.access ?? null
    },

    agentProjects(agent: AgentId): { projectId: ProjectId; access: AgentAccess }[] {
      return db.all<{ projectId: ProjectId; access: AgentAccess }>(`${choicesOf} ORDER BY project_id`, [agent])
    },

    /**
     * The latest choice counts in both scopes. Which projects are on the list changes only while the agent is
     * kept to it: one put there by choosing more than 'private', and taken off by choosing that.
     */
    setAgentProject(agent: AgentId, project: ProjectId, access: AgentAccess): void {
      db.run(
        `INSERT INTO agent_projects (agent_id, project_id, access, listed, at)
         SELECT id, ?, ?, project_scope = 'listed' AND ? <> 'private', ? FROM agents WHERE id = ?
         ON CONFLICT (agent_id, project_id) DO UPDATE SET access = excluded.access, at = excluded.at,
           listed = CASE (SELECT project_scope FROM agents WHERE id = agent_id)
                      WHEN 'listed' THEN excluded.listed ELSE listed END`,
        [project, access, access, now(), agent],
      )
    },

    projectIdsFor,

    /** Puts `project` right after `after` in this person's order, first of all for null. */
    placeProject(user: UserId, project: ProjectId, after: ProjectId | null): void {
      if (project === after) return
      transaction(() => {
        const order = projectIdsFor(user).filter((id) => id !== project)
        order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, project)
        writeOrder(user, order)
      })
    },

    createProject(p: ProjectFacts & { createdReason: string | null }, event: ChangeRecord): void {
      db.tx(() => {
        db.run(
          // AI agents may use the terminal and the browser of a new project (docs/decisions/84).
          'INSERT INTO projects (id, name, owner_id, lifecycle, icon, created_by_agent, member_agents, apps_live_from, created_reason, created_at, agent_terminal, agent_browser) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)',
          [
            p.id,
            p.name,
            p.owner,
            p.lifecycle,
            p.icon,
            p.createdByAgent,
            p.memberAgents ? 1 : 0,
            p.appsLiveFrom,
            p.createdReason,
            now(),
          ],
        )
        queueEvent(p.id, event)
        // An agent kept to some projects has the ones it makes itself (docs/decisions/45).
        if (p.createdByAgent !== null) {
          db.run(
            `INSERT INTO agent_projects (agent_id, project_id, access, listed, at)
             SELECT id, ?, 'write', 1, ? FROM agents WHERE id = ? AND project_scope = 'listed'`,
            [p.id, now(), p.createdByAgent],
          )
        }
      })
    },

    /**
     * Takes the project and every row that belongs to it out, and leaves word that its files are to go.
     * One transaction, `record` included, so the project is there whole or not at all.
     */
    deleteProject(id: ProjectId, at: string, record: () => void): void {
      transaction(() => {
        for (const { table, where } of projectRows) db.run(`DELETE FROM ${table} WHERE ${where}`, [id])
        db.run('INSERT INTO project_deletions (project_id, at) VALUES (?, ?)', [id, at])
        record()
        failpoint('delete.before_commit')
      })
      failpoint('delete.after_commit')
    },

    /**
     * Whether what just failed failed because its project was deleted. Asked while handling an error, which
     * can be after everything was closed: then nobody knows, and the error is reported as it is.
     */
    wasDeleted(id: string): boolean {
      try {
        return db.get('SELECT 1 AS x FROM project_deletions WHERE project_id = ?', [id]) !== null
      } catch {
        return false
      }
    },

    /** Every project ever deleted here, oldest first. */
    deletedProjects(): ProjectId[] {
      return db
        .all<{ id: ProjectId }>('SELECT project_id AS id FROM project_deletions ORDER BY at, project_id')
        .map((r) => r.id)
    },

    setLifecycle(id: ProjectId, to: ProjectLifecycle, event: ChangeRecord): void {
      transaction(() => {
        db.run('UPDATE projects SET lifecycle = ?, retired_at = ? WHERE id = ?', [
          to,
          to === 'retired' ? now() : null,
          id,
        ])
        queueEvent(id, event)
      })
    },

    pendingEvents(): { id: string; projectId: ProjectId; body: string }[] {
      return db
        .all<{ id: string; project_id: string; body: string }>(
          'SELECT id, project_id, body FROM event_outbox ORDER BY id',
        )
        .map((r) => ({ id: r.id, projectId: r.project_id as ProjectId, body: r.body }))
    },

    deleteEvents(ids: readonly string[]): void {
      db.tx(() => {
        for (const id of ids) db.run('DELETE FROM event_outbox WHERE id = ?', [id])
      })
    },

    /** Runs `fn` and queues the project's log event in one transaction, so the change and its record agree. */
    withEvent<T>(project: ProjectId, event: ChangeRecord, fn: () => T): T {
      return transaction(() => {
        const value = fn()
        queueEvent(project, event)
        return value
      })
    },

    /** The same for a change that may turn out to change nothing: then nothing is recorded. */
    withEventIf(project: ProjectId, event: ChangeRecord, fn: () => boolean): boolean {
      return transaction(() => {
        const changed = fn()
        if (changed) queueEvent(project, event)
        return changed
      })
    },

    setProjectName(id: ProjectId, name: string): void {
      db.run('UPDATE projects SET name = ? WHERE id = ?', [name, id])
    },

    setProjectIcon(id: ProjectId, icon: string | null): void {
      db.run('UPDATE projects SET icon = ? WHERE id = ?', [icon, id])
    },

    setMemberAgents(id: ProjectId, allowed: boolean): void {
      db.run('UPDATE projects SET member_agents = ? WHERE id = ?', [allowed ? 1 : 0, id])
    },

    /** Whether the owner lets AI agents use it here. null: not decided yet (store/built-in-tools.ts). */
    agentTool(id: ProjectId, tool: BuiltInTool): boolean | null {
      const r = db.get<{ on_: number | null }>(`SELECT agent_${tool} AS on_ FROM projects WHERE id = ?`, [id])
      return r?.on_ === undefined || r.on_ === null ? null : r.on_ === 1
    },

    setAgentTool(id: ProjectId, tool: BuiltInTool, on: boolean): void {
      db.run(`UPDATE projects SET agent_${tool} = ? WHERE id = ?`, [on ? 1 : 0, id])
    },

    /** The first answer for a project from before. What somebody has set since stays. */
    settleAgentTool(id: ProjectId, tool: BuiltInTool, on: boolean): void {
      db.run(`UPDATE projects SET agent_${tool} = coalesce(agent_${tool}, ?) WHERE id = ?`, [on ? 1 : 0, id])
    },

    setAppsLiveFrom(id: ProjectId, from: string | null): void {
      db.run('UPDATE projects SET apps_live_from = ? WHERE id = ?', [from, id])
    },

    setProjectOwner(id: ProjectId, owner: UserId): void {
      db.run('UPDATE projects SET owner_id = ? WHERE id = ?', [owner, id])
    },

    /** The reason an agent gave when it created this draft; null for projects people created. */
    createdReason(id: ProjectId): string | null {
      return db.get<{ r: string | null }>('SELECT created_reason AS r FROM projects WHERE id = ?', [id])?.r ?? null
    },

    deleteGrant(user: UserId, project: ProjectId): boolean {
      return db.run('DELETE FROM members WHERE user_id = ? AND project_id = ?', [user, project]).changes === 1
    },

    /** People holding a grant on the project, oldest grant first. The owner holds none. */
    memberGrants(project: ProjectId): { user: UserFacts; role: GrantRole }[] {
      return db
        .all<UserRow & { role: GrantRole }>(
          `SELECT ${userCols}, g.role AS role
           FROM users JOIN (
             SELECT user_id, role, created_at AS granted_at, rowid AS seq FROM members WHERE project_id = ?
           ) AS g ON g.user_id = users.id
           ORDER BY g.granted_at, g.seq`,
          [project],
        )
        .map((r) => ({ user: toUser(r), role: r.role }))
    },

    /** Who works the agent's browser tabs here. Whether it may have any is not said here. */
    browserState(agent: AgentId, project: ProjectId): BrowserState {
      const r = db.get<{ browser: BrowserState }>(
        'SELECT browser FROM agent_controls WHERE agent_id = ? AND project_id = ?',
        [agent, project],
      )
      return r?.browser ?? 'on'
    },

    setBrowserState(agent: AgentId, project: ProjectId, state: BrowserState): void {
      db.run(
        `INSERT INTO agent_controls (agent_id, project_id, browser) VALUES (?, ?, ?)
         ON CONFLICT (agent_id, project_id) DO UPDATE SET browser = excluded.browser`,
        [agent, project, state],
      )
    },

    /** `again`: the same thing as the last line only moves that line's time. */
    addBrowserLog(user: UserId, project: ProjectId, agent: AgentId | null, e: BrowserLogEntry, again: boolean): void {
      transaction(() => {
        const last = db.get<{
          id: number
          kind: string
          label: string | null
          host: string | null
          agent_id: string | null
        }>(
          'SELECT id, kind, label, host, agent_id FROM browser_log WHERE user_id = ? AND project_id = ? ORDER BY id DESC LIMIT 1',
          [user, project],
        )
        if (
          again &&
          last?.kind === e.kind &&
          last.label === e.label &&
          last.host === e.host &&
          last.agent_id === agent
        ) {
          db.run('UPDATE browser_log SET at = ? WHERE id = ?', [now(), last.id])
          return
        }
        db.run(
          'INSERT INTO browser_log (user_id, project_id, agent_id, kind, label, host, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [user, project, agent, e.kind, e.label, e.host, e.reason, now()],
        )
        db.run(
          `DELETE FROM browser_log WHERE user_id = ?1 AND project_id = ?2 AND id <= (
             SELECT id FROM browser_log WHERE user_id = ?1 AND project_id = ?2 ORDER BY id DESC LIMIT 1 OFFSET ?3)`,
          [user, project, browserLogKept],
        )
      })
    },

    /** Newest first. */
    browserLog(user: UserId, project: ProjectId, limit: number) {
      return db.all<
        Omit<BrowserLogEntry, 'kind'> & { id: number; kind: BrowserLogKind; agentId: AgentId | null; at: string }
      >(
        `SELECT id, agent_id AS agentId, kind, label, host, reason, at FROM browser_log
         WHERE user_id = ? AND project_id = ? ORDER BY id DESC LIMIT ?`,
        [user, project, limit],
      )
    },

    /**
     * Grants someone else gave the user that the user has not acknowledged yet, oldest first. A grant
     * the user gave themselves (the old owner after a transfer) is not news.
     */
    unseenGrants(user: UserId): { project: ProjectId; role: GrantRole; grantedBy: string; at: string }[] {
      return db
        .all<{ project_id: string; role: GrantRole; granted_by: string; created_at: string }>(
          `SELECT project_id, role, granted_by, created_at FROM members
           WHERE user_id = ?1 AND seen_at IS NULL AND granted_by != 'user:' || ?1
           ORDER BY created_at, rowid`,
          [user],
        )
        .map((r) => ({ project: r.project_id as ProjectId, role: r.role, grantedBy: r.granted_by, at: r.created_at }))
    },

    markGrantSeen(user: UserId, project: ProjectId): void {
      db.run('UPDATE members SET seen_at = ? WHERE user_id = ? AND project_id = ? AND seen_at IS NULL', [
        now(),
        user,
        project,
      ])
    },

    /**
     * Everyone else whose account is on, for picking who to add to a project. Those the user is in most
     * projects with (as owner or member) come first, then those who most lately joined one of them.
     */
    peopleFor(userId: UserId): UserFacts[] {
      return db
        .all<UserRow>(
          `WITH mine AS (
             SELECT id AS project_id FROM projects WHERE owner_id = ?1
             UNION SELECT project_id FROM members WHERE user_id = ?1
           ), seats AS (
             SELECT owner_id AS user_id, created_at AS joined_at FROM projects
              WHERE id IN (SELECT project_id FROM mine)
             UNION ALL SELECT user_id, created_at FROM members WHERE project_id IN (SELECT project_id FROM mine)
           ), together AS (
             SELECT user_id, count(*) AS shared, max(joined_at) AS latest FROM seats GROUP BY user_id
           )
           SELECT ${userCols} FROM users LEFT JOIN together ON together.user_id = users.id
           WHERE id != ?1 AND disabled_at IS NULL
           ORDER BY coalesce(shared, 0) DESC, latest DESC, name, id`,
          [userId],
        )
        .map(toUser)
    },

    /** The person's agents that are not revoked, oldest first. */
    agentsOf(owner: UserId): AgentFacts[] {
      return db
        .all<AgentRow>(
          `SELECT ${agentCols} FROM agents WHERE owner_id = ? AND revoked_at IS NULL ORDER BY created_at, id`,
          [owner],
        )
        .map(toAgent)
    },

    updateAgent(id: AgentId, input: { name: string; canCreateProjects: boolean; canBrowse: boolean }): void {
      db.run('UPDATE agents SET name = ?, can_create_projects = ?, can_browse = ? WHERE id = ?', [
        input.name,
        input.canCreateProjects ? 1 : 0,
        input.canBrowse ? 1 : 0,
        id,
      ])
    },

    /** Where the agent said it runs the last time it was connected. */
    setAgentSystem(id: AgentId, system: string): void {
      db.run('UPDATE agents SET system = ? WHERE id = ?', [system, id])
    },

    /** Revoking an agent is final: its picture and its personas go and every token it holds stops working. */
    revokeAgent(id: AgentId): void {
      transaction(() => {
        const at = now()
        db.run('UPDATE agents SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [at, id])
        db.run('UPDATE tokens SET revoked_at = ? WHERE agent_id = ? AND revoked_at IS NULL', [at, id])
        db.run('DELETE FROM agent_projects WHERE agent_id = ?', [id])
        avatars.remove({ agent: id })
        personas.removeAllOf(id)
      })
    },

    token(id: TokenId): TokenFacts | null {
      const r = db.get<TokenRow>(`SELECT ${tokenCols} FROM tokens WHERE id = ?`, [id])
      return r ? toToken(r) : null
    },

    /** The agent's tokens that are not revoked, newest first. Expired ones are included; the caller marks them. */
    tokensOf(agent: AgentId): TokenFacts[] {
      return db
        .all<TokenRow>(
          `SELECT ${tokenCols} FROM tokens WHERE agent_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, id DESC`,
          [agent],
        )
        .map(toToken)
    },

    touchToken(id: TokenId, at: string, from: string): void {
      db.run('UPDATE tokens SET last_used_at = ?, last_used_from = ? WHERE id = ?', [at, from, id])
    },

    /** Admin view: names and owners only. Returns no handle, so no content is reachable from here. */
    projectSummaries(): { id: ProjectId; name: string; owner: UserId }[] {
      return db
        .all<{ id: string; name: string; owner_id: string }>('SELECT id, name, owner_id FROM projects ORDER BY id')
        .map((r) => ({ id: r.id as ProjectId, name: r.name, owner: r.owner_id as UserId }))
    },
  }
}

export type AinaDb = ReturnType<typeof createAinaDb>
