import type { UserId } from '../core/ids'
import { isPast } from '../core/time'
import type { AinaDb, InviteFacts, LoginMethod } from '../store/aina-db'
import { type Client, issueLink, linkAccount, loginPolicy, randomSecret, startLogin } from './logins'
import type { NewPasskey } from './passkeys'
import { hashToken } from './session'

const day = 24 * 60 * 60_000

export const invitePolicy = { lifetimeMs: 7 * day } as const

/** What a person fills in when accepting an invite. */
export type NewAccount = { readonly username: string; readonly displayName: string; readonly timezone: string }

/** The first way to log in, chosen on the invite or reset page. */
export type FirstCredential =
  | { readonly kind: 'password'; readonly hash: string }
  | { readonly kind: 'passkey'; readonly passkey: NewPasskey; readonly name: string }

const iso = (t: number) => new Date(t).toISOString()

/** Stores the credential; the login this ceremony starts counts as opened by it. */
function addCredential(aina: AinaDb, userId: UserId, credential: FirstCredential, now: Date): LoginMethod {
  if (credential.kind === 'password') {
    aina.setPasswordHash(userId, credential.hash)
    return { kind: 'password' }
  }
  const passkeyId = aina.insertPasskey({ ...credential.passkey, userId, name: credential.name, at: now.toISOString() })
  return { kind: 'passkey', passkeyId }
}

/** An invite link token. Only its hash is stored; it works once, for invitePolicy.lifetimeMs. */
export function issueInvite(
  aina: AinaDb,
  createdBy: UserId,
  opts: { readonly username: string | null; readonly isAdmin: boolean },
  now: Date = new Date(),
): { token: string; expiresAt: string } {
  const token = randomSecret()
  const expiresAt = iso(now.getTime() + invitePolicy.lifetimeMs)
  aina.insertInvite({
    hash: hashToken(token),
    username: opts.username,
    isAdmin: opts.isAdmin,
    createdBy,
    at: now.toISOString(),
    expiresAt,
  })
  return { token, expiresAt }
}

/** The invite behind a token, or null when it is unknown, used, revoked or expired. */
export function openInvite(aina: AinaDb, token: string, now: Date = new Date()): InviteFacts | null {
  const invite = aina.inviteByHash(hashToken(token))
  if (!invite || invite.used || invite.revoked || isPast(invite.expiresAt, now.getTime())) return null
  return invite
}

export type Accepted = { readonly ok: true; readonly secret: string } | { readonly ok: false; readonly reason: 'taken' }

/**
 * Invite + account + first credential → a new account with its notes project, logged in. null when the
 * invite is no longer usable. An invite that names the account name wins over the one typed.
 * `userId` is passed when a passkey was already made for an account id chosen in advance.
 */
export function acceptInvite(
  aina: AinaDb,
  token: string,
  account: NewAccount,
  credential: FirstCredential,
  client: Client,
  opts: { readonly userId?: UserId; readonly inviteId?: string } = {},
  now: Date = new Date(),
): Accepted | null {
  return aina.transaction(() => {
    const invite = openInvite(aina, token, now)
    if (!invite || (opts.inviteId !== undefined && invite.id !== opts.inviteId)) return null
    const username = invite.username ?? account.username
    if (aina.userByUsername(username)) return { ok: false, reason: 'taken' } as const
    const { userId } = aina.createUser({
      ...(opts.userId ? { id: opts.userId } : {}),
      username,
      name: account.displayName,
      timezone: account.timezone,
      isAdmin: invite.isAdmin,
    })
    const method = addCredential(aina, userId, credential, now)
    if (!aina.useInvite(invite.id, userId, now.toISOString())) return null
    return { ok: true, secret: startLogin(aina, userId, method, client, now) } as const
  })
}

/** A reset link for an active account, valid for loginPolicy.resetLinkMs. */
export function issueResetLink(
  aina: AinaDb,
  userId: UserId,
  now: Date = new Date(),
): { token: string; expiresAt: string } {
  return {
    token: issueLink(aina, { purpose: 'reset', userId }, now),
    expiresAt: iso(now.getTime() + loginPolicy.resetLinkMs),
  }
}

/**
 * Reset link + new credential → every existing login of the account ends, and this browser is logged
 * in. A new password replaces the old one; a new passkey is added beside any others. null when the
 * link is no longer usable.
 */
export function completeReset(
  aina: AinaDb,
  token: string,
  credential: FirstCredential,
  client: Client,
  opts: { readonly userId?: UserId; readonly linkId?: string } = {},
  now: Date = new Date(),
): string | null {
  return aina.transaction(() => {
    const found = linkAccount(aina, token, 'reset', now)
    if (!found) return null
    if (opts.linkId !== undefined && found.link.id !== opts.linkId) return null
    if (opts.userId !== undefined && found.user.id !== opts.userId) return null
    if (!aina.useLoginLink(found.link.id, now.toISOString())) return null
    const method = addCredential(aina, found.user.id, credential, now)
    aina.deleteLoginsOf(found.user.id)
    return startLogin(aina, found.user.id, method, client, now)
  })
}
