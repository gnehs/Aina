import type { AgentId, ProjectId, TokenId, UserId } from '../core/ids'
import { isValidTime } from '../core/time'
import type { AinaDb } from '../store/aina-db'
import { hashToken } from './session'

/**
 * Issues a token for an agent. The secret is returned once and only its hash is stored. `projects`
 * limits it to those projects; an empty list means no project at all, never "all". An `expiresAt`
 * that is not a time is refused here rather than stored.
 */
export function issueAgentToken(
  aina: AinaDb,
  agentId: AgentId,
  opts: { name?: string; projects?: readonly ProjectId[]; expiresAt?: string } = {},
): { tokenId: TokenId; token: string } {
  if (opts.expiresAt !== undefined && !isValidTime(opts.expiresAt)) {
    throw new Error(`issueAgentToken: expiresAt "${opts.expiresAt}" is not a time`)
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = `aina_${Buffer.from(bytes).toString('base64url')}`
  const tokenId = aina.insertToken({
    agentId,
    hash: hashToken(token),
    name: opts.name ?? null,
    projects: opts.projects ?? 'all',
    expiresAt: opts.expiresAt ?? null,
  })
  return { tokenId, token }
}

/**
 * The token `issuer` calls /scim/v2 with, replacing the one before. When the admin who made it leaves it
 * can still disable accounts, since the departure is what the service most needs to be able to report,
 * and nothing else: they saw the token, and may still have it (auth/directory.ts).
 */
export function issueScimToken(aina: AinaDb, issuer: string, createdBy: UserId, now: Date = new Date()): string {
  const token = `aina_scim_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}`
  aina.scimToken.replace({ issuer, hash: hashToken(token), createdBy, at: now.toISOString() })
  return token
}
