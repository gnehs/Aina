import type { ScimGroupId, ScimUserId } from '../core/ids'
import { isPast } from '../core/time'
import { activeAdmin, disableAccount, enableAccount } from '../store/account-state'
import type { AinaDb, SecurityActor } from '../store/aina-db'
import type { DirectoryAttributes, DirectoryGroup, DirectoryPerson } from '../store/identities'
import { hashToken } from './session'
import type { SsoConfig } from './sso'

/**
 * The people and groups an identity service keeps here over SCIM (adapters/scim.ts speaks the wire).
 *
 * A person in the directory is not an account. Their account is the one their SSO login opens: the
 * SCIM externalId is the OIDC sub, so the two meet in sso_identities whichever came first. What the
 * directory decides is whether those accounts are on. Turning a person off, or removing them, disables
 * their accounts on the spot through the same step an admin uses, and their agents with them.
 *
 * The token that opens this was seen by the admin who made it. Once that person is no longer an enabled
 * admin it can only turn people off, or they could use it to bring themselves or anyone else back in.
 */
export type PersonInput = {
  readonly externalId: string
  readonly userName: string
  readonly active: boolean
  readonly attributes: DirectoryAttributes
}
export type GroupInput = {
  readonly externalId: string | null
  readonly displayName: string
  readonly members: readonly string[]
}
/**
 * exists: the externalId is taken. last_admin: it would leave the site with no enabled admin, so
 * nobody was disabled. unknown_member: a group names someone who is not in the directory. token_limited:
 * the token may only turn people off. unauthorized: the token was replaced while its request was arriving.
 */
export type DirectoryRefusal =
  'not_found' | 'exists' | 'last_admin' | 'unknown_member' | 'token_limited' | 'unauthorized'
export type DirectoryResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: DirectoryRefusal }

const tokenTouchEveryMs = 60_000
const refuse = (reason: DirectoryRefusal) => ({ ok: false, reason }) as const

/** Thrown inside a transaction to undo it whole. */
class LastAdmin extends Error {}

export type Directories = {
  /** The directory, for a request that carries the SCIM token. Nothing else opens it, an agent's token included. */
  open(request: Request): Directory | null
}

export function createDirectory(
  aina: AinaDb,
  configNow: () => SsoConfig | null,
  clock: () => Date = () => new Date(),
): Directories {
  return {
    open(request) {
      const config = configNow()
      if (!config) return null
      const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
      const hash = token ? hashToken(token) : null
      const known = hash ? aina.scimToken.byHash(config.issuer, hash) : null
      if (!hash || !known) return null
      const now = clock()
      if (known.lastUsedAt === null || isPast(Date.parse(known.lastUsedAt) + tokenTouchEveryMs, now.getTime())) {
        aina.scimToken.touch(hash, now.toISOString())
      }
      return directoryFor(aina, config, hash, clock)
    },
  }
}

/** The directory as the token with this hash may use it. */
function directoryFor(aina: AinaDb, config: SsoConfig, tokenHash: string, clock: () => Date) {
  const { issuer } = config
  const { directory } = aina
  const service: SecurityActor = { kind: 'idp', name: config.name }

  /**
   * Asked inside each write, not when the request arrived: a body can be sent slowly enough to outlast
   * the admin who made the token.
   */
  const tokenRefuses = (turnsOn: boolean): 'unauthorized' | 'token_limited' | null => {
    const token = aina.scimToken.byHash(issuer, tokenHash)
    if (!token) return 'unauthorized'
    return turnsOn && !activeAdmin(aina, token.createdBy) ? 'token_limited' : null
  }

  /**
   * Makes the person's accounts agree with the directory: all of them, or none when one must stay on. An
   * account comes back only when nobody it was linked to is off, so linking someone else is no way around it.
   */
  const apply = (externalId: string, active: boolean, at: string) => {
    if (active && tokenRefuses(true)) return
    aina.identities.setOff(issuer, externalId, active ? null : at)
    for (const id of aina.identities.accountsOf(issuer, externalId)) {
      if (!active && disableAccount(aina, id, service, at) === 'last_admin') throw new LastAdmin()
      if (active && !aina.identities.anyOff(id)) enableAccount(aina, id, service, at)
    }
  }

  /** `write` in one transaction, undone whole when it would disable the last enabled admin. */
  const change = <T>(turnsOn: boolean, write: () => T): DirectoryResult<T> => {
    try {
      return aina.transaction(() => {
        const refused = tokenRefuses(turnsOn)
        return refused ? refuse(refused) : { ok: true, value: write() }
      })
    } catch (e) {
      if (!(e instanceof LastAdmin)) throw e
      return refuse('last_admin')
    }
  }

  const personOf = (id: string) => {
    const p = directory.person(issuer, id)
    if (!p) throw new Error(`directory: ${id} is gone inside its own transaction`)
    return p
  }
  const groupOf = (id: string) => {
    const g = directory.group(issuer, id)
    if (!g) throw new Error(`directory: ${id} is gone inside its own transaction`)
    return g
  }
  const membersOf = (ids: readonly string[]): ScimUserId[] | null => {
    const found = ids.flatMap((id) => directory.person(issuer, id)?.id ?? [])
    return found.length === ids.length ? found : null
  }

  return {
    people: () => directory.people(issuer),
    person: (id: string) => directory.person(issuer, id),

    /** Someone coming back gets the account they had: only what this service disabled is enabled again. */
    addPerson(input: PersonInput): DirectoryResult<DirectoryPerson> {
      if (directory.personBySubject(issuer, input.externalId)) return refuse('exists')
      const at = clock().toISOString()
      const result = change(input.active, () => {
        const id = directory.addPerson({ issuer, ...input, at })
        apply(input.externalId, input.active, at)
        return personOf(id)
      })
      // Still on, so that is how they are kept: the admin page has a row to show, and the next sync asks again.
      if (!result.ok && result.reason === 'last_admin') {
        directory.markRefused(directory.addPerson({ issuer, ...input, active: true, at }), at)
      }
      return result
    },

    updatePerson(id: string, next: Omit<PersonInput, 'externalId'>): DirectoryResult<DirectoryPerson> {
      const person = directory.person(issuer, id)
      if (!person) return refuse('not_found')
      const at = clock().toISOString()
      const result = change(next.active && !person.active, () => {
        directory.updatePerson(person.id, next, at)
        apply(person.externalId, next.active, at)
        return personOf(id)
      })
      if (!result.ok && result.reason === 'last_admin') directory.markRefused(person.id, at)
      return result
    },

    /** Their accounts are disabled, never deleted: projects stay where they are, and coming back is possible. */
    removePerson(id: string): DirectoryResult<null> {
      const person = directory.person(issuer, id)
      if (!person) return refuse('not_found')
      const at = clock().toISOString()
      const result = change(false, () => {
        apply(person.externalId, false, at)
        directory.removePerson(person.id)
        return null
      })
      if (!result.ok && result.reason === 'last_admin') directory.markRefused(person.id, at)
      return result
    },

    groups: () => directory.groups(issuer),
    group: (id: string) => directory.group(issuer, id),

    /** Groups are kept so the service can read back what it wrote. They grant nothing: see rationale.md. */
    addGroup(input: GroupInput): DirectoryResult<DirectoryGroup> {
      if (input.externalId && directory.groups(issuer).some((g) => g.externalId === input.externalId))
        return refuse('exists')
      const members = membersOf(input.members)
      if (!members) return refuse('unknown_member')
      const id: ScimGroupId = directory.addGroup({ issuer, ...input, members, at: clock().toISOString() })
      return { ok: true, value: groupOf(id) }
    },
    updateGroup(id: string, next: Omit<GroupInput, 'externalId'>): DirectoryResult<DirectoryGroup> {
      const group = directory.group(issuer, id)
      if (!group) return refuse('not_found')
      const members = membersOf(next.members)
      if (!members) return refuse('unknown_member')
      directory.updateGroup(group.id, { displayName: next.displayName, members }, clock().toISOString())
      return { ok: true, value: groupOf(id) }
    },
    removeGroup(id: string): DirectoryResult<null> {
      const group = directory.group(issuer, id)
      if (!group) return refuse('not_found')
      directory.removeGroup(group.id)
      return { ok: true, value: null }
    },
  }
}

export type Directory = ReturnType<typeof directoryFor>
