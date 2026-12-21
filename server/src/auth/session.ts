import type { Actor, Session, Via } from '../core/actor'
import type { LoginId, UserId } from '../core/ids'
import type { AinaDb } from '../store/aina-db'
import { sha256Text } from '../store/files'

/** The Session constructor. Exported for auth/ only (layers.ts restricts it); nothing else can forge one. */
export function mintSession(actor: Actor, via: Via): Session {
  return Object.freeze({ actor, via }) as Session
}

/**
 * Every login ceremony ends here. A ceremony (one-time link now; password, passkey, OIDC later) verifies
 * its credential and starts a login (auth/logins.ts); each request then turns that login into a Session
 * through this function. A disabled or unknown user gets null, so disabling an account takes effect on
 * the next request.
 */
export function humanSession(
  aina: AinaDb,
  login: { readonly id: LoginId; readonly userId: UserId },
  via: Via,
): Session | null {
  const user = aina.user(login.userId)
  if (!user || user.disabled) return null
  return mintSession({ kind: 'human', userId: user.id, loginId: login.id }, via)
}

export function hashToken(token: string): string {
  return sha256Text(token)
}

/** Bearer token → agent Session. Re-reads aina.db every call: revoked, expired or orphaned tokens fail. */
export function agentSessionFromToken(aina: AinaDb, token: string, via: Via, now: Date = new Date()): Session | null {
  const t = aina.tokenByHash(hashToken(token))
  if (!t || t.revoked) return null
  if (t.expiresAt !== null && Date.parse(t.expiresAt) <= now.getTime()) return null
  const agent = aina.agent(t.agentId)
  if (!agent || agent.revoked) return null
  const owner = aina.user(agent.owner)
  if (!owner || owner.disabled) return null
  return mintSession(
    {
      kind: 'agent',
      agentId: agent.id,
      owner: agent.owner,
      tokenId: t.id,
      tokenProjects: t.projects === 'all' ? 'all' : new Set(t.projects),
      canCreateProjects: agent.canCreateProjects,
    },
    via,
  )
}
