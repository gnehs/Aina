import type { UserId } from '../core/ids'
import type { AinaDb, SecurityActor, SecurityEventKind } from './aina-db'

/**
 * Turning an account off and on, and its admin right, in one place: an admin does it on the web, and
 * the identity service over SCIM or at an SSO login. Whoever asks, the same things end together and
 * the account's security record says who it was.
 */
export type StateChange = 'done' | 'unchanged' | 'last_admin'

const record = (aina: AinaDb, id: UserId, kind: SecurityEventKind, by: SecurityActor, at: string) =>
  aina.addSecurityEvent(id, { kind, by, device: null, ip: null, label: null }, at)

/** Whether taking this account away would leave the site with no enabled admin. */
const lastAdmin = (aina: AinaDb, id: UserId) => {
  const user = aina.user(id)
  return user?.isAdmin === true && !user.disabled && aina.activeAdminCount(id) === 0
}

/**
 * The account's logins end now, its invites and reset links die, and its agents' tokens fail on their
 * next request for as long as it stays disabled (auth/session.ts). Refuses the last enabled admin.
 */
export function disableAccount(aina: AinaDb, id: UserId, by: SecurityActor, at: string): StateChange {
  return aina.transaction(() => {
    if (lastAdmin(aina, id)) return 'last_admin'
    const already = aina.user(id)?.disabled === true
    aina.disableUser(id, by.kind === 'idp' ? 'idp' : 'admin')
    if (already) return 'unchanged'
    aina.deleteLoginsOf(id)
    aina.revokeLinksBy(id, at)
    record(aina, id, 'disabled', by, at)
    return 'done'
  })
}

/** The identity service only lifts a disabling of its own; an admin's stays until an admin lifts it. */
export function enableAccount(aina: AinaDb, id: UserId, by: SecurityActor, at: string): StateChange {
  return aina.transaction(() => {
    const user = aina.user(id)
    if (!user?.disabled || (by.kind === 'idp' && user.disabledBy !== 'idp')) return 'unchanged'
    aina.enableUser(id)
    record(aina, id, 'enabled', by, at)
    return 'done'
  })
}

/** Losing the right also revokes the unused invites and reset links they made. Refuses the last enabled admin. */
export function changeAdmin(aina: AinaDb, id: UserId, isAdmin: boolean, by: SecurityActor, at: string): StateChange {
  return aina.transaction(() => {
    if (aina.user(id)?.isAdmin === isAdmin) return 'unchanged'
    if (!isAdmin && lastAdmin(aina, id)) return 'last_admin'
    aina.setAdmin(id, isAdmin)
    if (!isAdmin) aina.revokeLinksBy(id, at)
    record(aina, id, isAdmin ? 'admin_granted' : 'admin_revoked', by, at)
    return 'done'
  })
}

/**
 * Whether SSO is the only way in. It was turned on for one issuer and applies only while that issuer is
 * the configured one: taking AINA_OIDC_ISSUER away, or pointing it elsewhere, brings the other ways back.
 */
export const ssoOnly = (aina: AinaDb, issuer: string | null): boolean =>
  issuer !== null && aina.setting('sso_only') === issuer
