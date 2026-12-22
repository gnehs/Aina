import type { ScimGroupId, ScimUserId } from '../core/ids'
import { isPast } from '../core/time'
import { disableAccount, enableAccount } from '../store/account-state'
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
 * nothing was changed. unknown_member: a group names someone who is not in the directory.
 */
export type DirectoryRefusal = 'not_found' | 'exists' | 'last_admin' | 'unknown_member'
export type DirectoryResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: DirectoryRefusal }

const tokenTouchEveryMs = 60_000
const refuse = (reason: DirectoryRefusal) => ({ ok: false, reason }) as const

/** Thrown inside a transaction to undo it whole. */
class LastAdmin extends Error {}

export function createDirectory(aina: AinaDb, config: SsoConfig, clock: () => Date = () => new Date()) {
  const { issuer } = config
  const { directory } = aina
  const service: SecurityActor = { kind: 'idp', name: config.name }

  /** Makes the person's accounts agree with the directory: all of them, or none when one must stay on. */
  const apply = (externalId: string, active: boolean, at: string) => {
    for (const id of aina.identities.accountsOf(issuer, externalId)) {
      const result = active ? enableAccount(aina, id, service, at) : disableAccount(aina, id, service, at)
      if (result === 'last_admin') throw new LastAdmin()
    }
  }

  /** `write` in one transaction. A refusal is kept on the person, for the admin page to show. */
  const change = <T>(person: DirectoryPerson | null, at: string, write: () => T): DirectoryResult<T> => {
    try {
      return { ok: true, value: aina.transaction(write) }
    } catch (e) {
      if (!(e instanceof LastAdmin)) throw e
      if (person) directory.markRefused(person.id, at)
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
    /** Whether a request carries the SCIM token. Nothing else opens the directory, an agent's token included. */
    authorized(request: Request): boolean {
      const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
      const hash = token ? hashToken(token) : null
      const known = hash ? aina.scimToken.byHash(hash) : null
      if (!hash || !known) return false
      const now = clock()
      if (known.lastUsedAt === null || isPast(Date.parse(known.lastUsedAt) + tokenTouchEveryMs, now.getTime())) {
        aina.scimToken.touch(hash, now.toISOString())
      }
      return true
    },

    people: () => directory.people(issuer),
    person: (id: string) => directory.person(issuer, id),

    /** Someone coming back gets the account they had: only what this service disabled is enabled again. */
    addPerson(input: PersonInput): DirectoryResult<DirectoryPerson> {
      if (directory.personBySubject(issuer, input.externalId)) return refuse('exists')
      const at = clock().toISOString()
      return change(null, at, () => {
        const id = directory.addPerson({ issuer, ...input, at })
        apply(input.externalId, input.active, at)
        return personOf(id)
      })
    },

    updatePerson(id: string, next: Omit<PersonInput, 'externalId'>): DirectoryResult<DirectoryPerson> {
      const person = directory.person(issuer, id)
      if (!person) return refuse('not_found')
      const at = clock().toISOString()
      return change(person, at, () => {
        directory.updatePerson(person.id, next, at)
        apply(person.externalId, next.active, at)
        return personOf(id)
      })
    },

    /** Their accounts are disabled, never deleted: projects stay where they are, and coming back is possible. */
    removePerson(id: string): DirectoryResult<null> {
      const person = directory.person(issuer, id)
      if (!person) return refuse('not_found')
      const at = clock().toISOString()
      return change(person, at, () => {
        apply(person.externalId, false, at)
        directory.removePerson(person.id)
        return null
      })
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

export type Directory = ReturnType<typeof createDirectory>
