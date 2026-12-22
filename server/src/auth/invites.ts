import type { UserId } from '../core/ids'
import { isPast } from '../core/time'
import { activeAdmin } from '../store/account-state'
import type { AinaDb, InviteFacts, LoginMethod, SecurityActor } from '../store/aina-db'
import { type Client, describeDevice, issueLink, linkAccount, loginPolicy, randomSecret, startLogin } from './logins'
import type { NewPasskey } from './passkeys'
import { hashToken } from './session'

const day = 24 * 60 * 60_000

export const invitePolicy = {
  lifetimeMs: 7 * day,
  /**
   * "That name is taken" answers one invite gives before it is used up. The answer comes only when
   * someone tries to redeem it, so holding an invite tells you whether at most this many names exist.
   */
  takenAnswers: 5,
} as const

/** What a person fills in when accepting an invite. */
export type NewAccount = { readonly username: string; readonly displayName: string; readonly timezone: string }

/** The first way to log in, chosen on the invite or reset page. */
export type FirstCredential =
  | { readonly kind: 'password'; readonly hash: string }
  | { readonly kind: 'passkey'; readonly passkey: NewPasskey; readonly name: string }
  | { readonly kind: 'sso'; readonly issuer: string; readonly subject: string; readonly label: string | null }

const iso = (t: number) => new Date(t).toISOString()

const credentialLabel = (credential: FirstCredential): string | null => {
  if (credential.kind === 'passkey') return credential.name
  return credential.kind === 'sso' ? credential.label : null
}

/** Stores the credential; the login this ceremony starts counts as opened by it. */
function addCredential(aina: AinaDb, userId: UserId, credential: FirstCredential, now: Date): LoginMethod {
  if (credential.kind === 'password') {
    aina.setPasswordHash(userId, credential.hash)
    return { kind: 'password' }
  }
  if (credential.kind === 'sso') {
    const { issuer, subject, label } = credential
    // An admin's invite or reset link: allowed by hand, whatever groups they are in.
    aina.identities.link({ issuer, subject, label, userId, joinedBy: null, at: now.toISOString() })
    return { kind: 'sso' }
  }
  const passkeyId = aina.insertPasskey({ ...credential.passkey, userId, name: credential.name, at: now.toISOString() })
  return { kind: 'passkey', passkeyId }
}

/** Whether the person at the identity service already has an account other than `userId`. */
const linkedElsewhere = (aina: AinaDb, credential: FirstCredential, userId: UserId | null) => {
  const holder = credential.kind === 'sso' ? aina.identities.bySubject(credential.issuer, credential.subject) : null
  return holder !== null && holder.userId !== userId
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

/**
 * The invite behind a token, or null when it is unknown, used, revoked or expired, or when whoever
 * made it is no longer an enabled admin.
 */
export function openInvite(aina: AinaDb, token: string, now: Date = new Date()): InviteFacts | null {
  const invite = aina.inviteByHash(hashToken(token))
  if (!invite || invite.used || invite.revoked || isPast(invite.expiresAt, now.getTime())) return null
  return activeAdmin(aina, invite.createdBy) ? invite : null
}

/** An admin as the security record names them, or the server command when `by` is null. */
export function actorOf(aina: AinaDb, by: UserId | null): SecurityActor {
  if (by === null) return { kind: 'server' }
  return { kind: 'admin', userId: by, name: aina.user(by)?.name ?? by }
}

/** taken: the account name is. linked: the SSO identity already opens another account. */
export type Accepted =
  { readonly ok: true; readonly secret: string } | { readonly ok: false; readonly reason: 'taken' | 'linked' }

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
    if (linkedElsewhere(aina, credential, null)) return { ok: false, reason: 'linked' } as const
    const username = invite.username ?? account.username
    if (aina.userByUsername(username)) {
      aina.countTakenAnswer(invite.id, invitePolicy.takenAnswers, now.toISOString())
      return { ok: false, reason: 'taken' } as const
    }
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

/**
 * A reset link for an active account, valid for loginPolicy.resetLinkMs. `by` is the admin who asked
 * for it, or null for the server command; the account's security record says which.
 */
export function issueResetLink(
  aina: AinaDb,
  userId: UserId,
  by: UserId | null,
  now: Date = new Date(),
): { token: string; expiresAt: string } {
  return aina.transaction(() => {
    const token = issueLink(aina, { purpose: 'reset', userId, createdBy: by }, now)
    const event = { kind: 'reset_link_created', by: actorOf(aina, by), device: null, ip: null, label: null } as const
    aina.addSecurityEvent(userId, event, now.toISOString())
    return { token, expiresAt: iso(now.getTime() + loginPolicy.resetLinkMs) }
  })
}

/**
 * Reset link + new credential → the account's old password, passkeys, SSO links, logins and known
 * devices are all gone, whoever was linked before can no longer have it disabled, the new credential is its only way in, and this browser is logged in. Whoever held the
 * link, the owner or the admin who made it, ends up the only one who can log in, and the account's
 * security record says who made the link and which browser used it. null when the link is no longer
 * usable, or the new credential is an SSO identity that opens another account.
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
    const userId = found.user.id
    if (linkedElsewhere(aina, credential, userId)) return null
    if (!aina.useLoginLink(found.link.id, now.toISOString())) return null
    aina.setPasswordHash(userId, null)
    aina.identities.forget(userId)
    aina.deletePasskeysOf(userId)
    aina.deleteLoginsOf(userId)
    aina.forgetDevices(userId, new Date(0).toISOString())
    const method = addCredential(aina, userId, credential, now)
    aina.addSecurityEvent(
      userId,
      {
        kind: 'reset_completed',
        by: actorOf(aina, found.link.createdBy),
        device: describeDevice(client.userAgent),
        ip: client.ip,
        label: credentialLabel(credential),
      },
      now.toISOString(),
    )
    return startLogin(aina, userId, method, client, now)
  })
}
