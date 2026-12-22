import { newId, type ScimGroupId, type ScimUserId, type SsoIdentityId, type UserId } from '../core/ids'
import type { Db } from './sqlite'

/**
 * What let someone's first login make their account without anyone acting: the allowed group, the admin
 * group, or being in the directory. Their later logins have to meet it again (auth/sso.ts).
 */
export type JoinedBy = 'group' | 'admin_group' | 'directory'

/** A person at an identity service, linked to an account. `issuer` and `subject` are all that identifies them. */
export type SsoIdentity = {
  readonly id: SsoIdentityId
  readonly issuer: string
  readonly subject: string
  readonly userId: UserId
  /** Their account name at the identity service, for people to recognize. */
  readonly label: string | null
  readonly joinedBy: JoinedBy | null
  readonly linkedAt: string
  readonly lastUsedAt: string | null
}
type IdentityRow = {
  id: string
  issuer: string
  subject: string
  user_id: string
  label: string | null
  joined_by: JoinedBy | null
  created_at: string
  last_used_at: string | null
}
const identityCols = 'id, issuer, subject, user_id, label, joined_by, created_at, last_used_at'
const toIdentity = (r: IdentityRow): SsoIdentity => ({
  id: r.id as SsoIdentityId,
  issuer: r.issuer,
  subject: r.subject,
  userId: r.user_id as UserId,
  label: r.label,
  joinedBy: r.joined_by,
  linkedAt: r.created_at,
  lastUsedAt: r.last_used_at,
})

/** What the identity service sent about a person, kept so it reads back exactly what it wrote. */
export type DirectoryAttributes = {
  readonly name?: { readonly givenName?: string | undefined; readonly familyName?: string | undefined } | undefined
  readonly displayName?: string | undefined
  readonly emails?:
    | readonly {
        readonly value: string
        readonly type?: string | undefined
        readonly primary?: boolean | undefined
      }[]
    | undefined
}
/** One person in the directory. `externalId` is the OIDC `sub`. */
export type DirectoryPerson = {
  readonly id: ScimUserId
  readonly externalId: string
  readonly userName: string
  readonly active: boolean
  readonly attributes: DirectoryAttributes
  readonly refusedAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
}
type PersonRow = {
  id: string
  external_id: string
  user_name: string
  active: number
  attributes: string
  refused_at: string | null
  created_at: string
  updated_at: string
}
const personCols = 'id, external_id, user_name, active, attributes, refused_at, created_at, updated_at'
const toPerson = (r: PersonRow): DirectoryPerson => ({
  id: r.id as ScimUserId,
  externalId: r.external_id,
  userName: r.user_name,
  active: r.active === 1,
  attributes: JSON.parse(r.attributes) as DirectoryAttributes,
  refusedAt: r.refused_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

export type DirectoryGroup = {
  readonly id: ScimGroupId
  readonly externalId: string | null
  readonly displayName: string
  readonly members: readonly ScimUserId[]
  readonly createdAt: string
  readonly updatedAt: string
}
type GroupRow = {
  id: string
  external_id: string | null
  display_name: string
  members: string
  created_at: string
  updated_at: string
}
const groupCols = `id, external_id, display_name, created_at, updated_at,
  (SELECT json_group_array(scim_user_id) FROM scim_group_members WHERE group_id = scim_groups.id) AS members`
const toGroup = (r: GroupRow): DirectoryGroup => ({
  id: r.id as ScimGroupId,
  externalId: r.external_id,
  displayName: r.display_name,
  members: JSON.parse(r.members) as ScimUserId[],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

export type ScimTokenFacts = {
  readonly createdBy: UserId
  readonly createdAt: string
  readonly lastUsedAt: string | null
}

type TokenRow = { created_by: string; created_at: string; last_used_at: string | null }
const tokenCols = 'created_by, created_at, last_used_at'
const toToken = (r: TokenRow): ScimTokenFacts => ({
  createdBy: r.created_by as UserId,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
})

/** Part of createAinaDb: the tables of migration aina 0008. */
export function createIdentityTables(db: Db, transaction: <T>(fn: () => T) => T) {
  const setMembers = (id: ScimGroupId, members: readonly ScimUserId[]) => {
    db.run('DELETE FROM scim_group_members WHERE group_id = ?', [id])
    for (const m of new Set(members))
      db.run('INSERT INTO scim_group_members (group_id, scim_user_id) VALUES (?, ?)', [id, m])
  }

  const identities = {
    /**
     * `joinedBy` null: someone allowed it by hand. Fails on the unique indexes when the person or the
     * account already has a current link.
     */
    link(input: {
      issuer: string
      subject: string
      userId: UserId
      label: string | null
      joinedBy: JoinedBy | null
      at: string
    }): void {
      db.run(
        'INSERT INTO sso_identities (id, issuer, subject, user_id, label, joined_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [newId.ssoIdentity(), input.issuer, input.subject, input.userId, input.label, input.joinedBy, input.at],
      )
    },
    /** How this person first came to be linked to this account; null when by hand, or never. */
    joinedBefore(issuer: string, subject: string, userId: UserId): JoinedBy | null {
      return (
        db.get<{ joined_by: JoinedBy | null }>(
          'SELECT joined_by FROM sso_identities WHERE issuer = ? AND subject = ? AND user_id = ? ORDER BY id LIMIT 1',
          [issuer, subject, userId],
        )?.joined_by ?? null
      )
    },
    /** The account a person is linked to now. */
    bySubject(issuer: string, subject: string): SsoIdentity | null {
      const r = db.get<IdentityRow>(
        `SELECT ${identityCols} FROM sso_identities WHERE issuer = ? AND subject = ? AND unlinked_at IS NULL`,
        [issuer, subject],
      )
      return r ? toIdentity(r) : null
    },
    /** The person an account is linked to now. */
    ofUser(issuer: string, userId: UserId): SsoIdentity | null {
      const r = db.get<IdentityRow>(
        `SELECT ${identityCols} FROM sso_identities WHERE issuer = ? AND user_id = ? AND unlinked_at IS NULL`,
        [issuer, userId],
      )
      return r ? toIdentity(r) : null
    },
    touch(id: SsoIdentityId, label: string | null, at: string): void {
      db.run('UPDATE sso_identities SET last_used_at = ?, label = COALESCE(?, label) WHERE id = ?', [at, label, id])
    },
    /**
     * The account's owner ends its current link, whichever service it is to. The row stays, so unlinking,
     * or linking someone else instead, does not take the account out of the identity service's reach.
     */
    unlink(userId: UserId, at: string): void {
      db.run('UPDATE sso_identities SET unlinked_at = ? WHERE user_id = ? AND unlinked_at IS NULL', [at, userId])
    },
    /** The account was reset: whoever was linked before may not be its owner, so nothing ties them to it any more. */
    forget(userId: UserId): void {
      db.run('DELETE FROM sso_identities WHERE user_id = ?', [userId])
    },
    /** Every account this person answers for: the one linked now, and any whose owner unlinked it. */
    accountsOf(issuer: string, subject: string): UserId[] {
      return db
        .all<{ user_id: string }>('SELECT DISTINCT user_id FROM sso_identities WHERE issuer = ? AND subject = ?', [
          issuer,
          subject,
        ])
        .map((r) => r.user_id as UserId)
    },
    /** The directory turned this person off or removed them (`offAt`), or has them back (null). */
    setOff(issuer: string, subject: string, offAt: string | null): void {
      db.run('UPDATE sso_identities SET off_at = ? WHERE issuer = ? AND subject = ?', [offAt, issuer, subject])
    },
    /** Whether anyone this account was linked to is turned off. */
    anyOff(userId: UserId): boolean {
      return db.get('SELECT 1 FROM sso_identities WHERE user_id = ? AND off_at IS NOT NULL', [userId]) !== null
    },
  }

  /** The people and groups an identity service keeps here over SCIM, one directory per issuer. */
  const directory = {
    /** Oldest first, so pages stay put while someone reads them. */
    people(issuer: string): DirectoryPerson[] {
      return db
        .all<PersonRow>(`SELECT ${personCols} FROM scim_users WHERE issuer = ? ORDER BY id`, [issuer])
        .map(toPerson)
    },
    person(issuer: string, id: string): DirectoryPerson | null {
      const r = db.get<PersonRow>(`SELECT ${personCols} FROM scim_users WHERE issuer = ? AND id = ?`, [issuer, id])
      return r ? toPerson(r) : null
    },
    personBySubject(issuer: string, subject: string): DirectoryPerson | null {
      const r = db.get<PersonRow>(`SELECT ${personCols} FROM scim_users WHERE issuer = ? AND external_id = ?`, [
        issuer,
        subject,
      ])
      return r ? toPerson(r) : null
    },
    addPerson(input: {
      issuer: string
      externalId: string
      userName: string
      active: boolean
      attributes: DirectoryAttributes
      at: string
    }): ScimUserId {
      const id = newId.scimUser()
      db.run(
        `INSERT INTO scim_users (id, issuer, external_id, user_name, active, attributes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.issuer,
          input.externalId,
          input.userName,
          input.active ? 1 : 0,
          JSON.stringify(input.attributes),
          input.at,
          input.at,
        ],
      )
      return id
    },
    /** Also clears a refusal: the service has now been told yes. */
    updatePerson(
      id: ScimUserId,
      next: { userName: string; active: boolean; attributes: DirectoryAttributes },
      at: string,
    ): void {
      db.run(
        'UPDATE scim_users SET user_name = ?, active = ?, attributes = ?, refused_at = NULL, updated_at = ? WHERE id = ?',
        [next.userName, next.active ? 1 : 0, JSON.stringify(next.attributes), at, id],
      )
    },
    markRefused(id: ScimUserId, at: string): void {
      db.run('UPDATE scim_users SET refused_at = ? WHERE id = ?', [at, id])
    },
    removePerson(id: ScimUserId): void {
      db.run('DELETE FROM scim_users WHERE id = ?', [id])
    },

    groups(issuer: string): DirectoryGroup[] {
      return db
        .all<GroupRow>(`SELECT ${groupCols} FROM scim_groups WHERE issuer = ? ORDER BY id`, [issuer])
        .map(toGroup)
    },
    group(issuer: string, id: string): DirectoryGroup | null {
      const r = db.get<GroupRow>(`SELECT ${groupCols} FROM scim_groups WHERE issuer = ? AND id = ?`, [issuer, id])
      return r ? toGroup(r) : null
    },
    addGroup(input: {
      issuer: string
      externalId: string | null
      displayName: string
      members: readonly ScimUserId[]
      at: string
    }): ScimGroupId {
      const id = newId.scimGroup()
      transaction(() => {
        db.run(
          'INSERT INTO scim_groups (id, issuer, external_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          [id, input.issuer, input.externalId, input.displayName, input.at, input.at],
        )
        setMembers(id, input.members)
      })
      return id
    },
    updateGroup(id: ScimGroupId, next: { displayName: string; members: readonly ScimUserId[] }, at: string): void {
      transaction(() => {
        db.run('UPDATE scim_groups SET display_name = ?, updated_at = ? WHERE id = ?', [next.displayName, at, id])
        setMembers(id, next.members)
      })
    },
    removeGroup(id: ScimGroupId): void {
      db.run('DELETE FROM scim_groups WHERE id = ?', [id])
    },
  }

  /**
   * The one token an identity service calls /scim/v2 with. A table of its own, so no agent token is ever
   * one, and good only for the issuer it was made for.
   */
  const scimToken = {
    /** Replaces the token there was: only the newest works. */
    replace(input: { issuer: string; hash: string; createdBy: UserId; at: string }): void {
      transaction(() => {
        db.run('DELETE FROM scim_tokens')
        db.run('INSERT INTO scim_tokens (hash, issuer, created_by, created_at) VALUES (?, ?, ?, ?)', [
          input.hash,
          input.issuer,
          input.createdBy,
          input.at,
        ])
      })
    },
    current(issuer: string): ScimTokenFacts | null {
      const r = db.get<TokenRow>(`SELECT ${tokenCols} FROM scim_tokens WHERE issuer = ?`, [issuer])
      return r ? toToken(r) : null
    },
    byHash(issuer: string, hash: string): ScimTokenFacts | null {
      const r = db.get<TokenRow>(`SELECT ${tokenCols} FROM scim_tokens WHERE issuer = ? AND hash = ?`, [issuer, hash])
      return r ? toToken(r) : null
    },
    touch(hash: string, at: string): void {
      db.run('UPDATE scim_tokens SET last_used_at = ? WHERE hash = ?', [at, hash])
    },
    /** False when there was none. */
    revoke(): boolean {
      return db.run('DELETE FROM scim_tokens').changes > 0
    },
  }

  return { identities, directory, scimToken }
}
