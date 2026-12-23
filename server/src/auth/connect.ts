import type { ApprovedAgent, ConnectAnswer, ConnectClaim, ConnectDesk, Connection } from '../core/connect'
import type { AgentId, TokenId, UserId } from '../core/ids'
import { verifies, withQuery } from '../core/oauth'
import { isPast } from '../core/time'
import type { AinaDb } from '../store/aina-db'
import type { LimitKey, Limits } from './limits'
import { randomSecret } from './logins'
import { hashToken } from './session'
import { issueAgentToken } from './tokens'

const second = 1000

export const connectPolicy = {
  lifetimeMs: 10 * 60 * second,
  /** How far apart an agent must keep its questions, and how much farther each time it does not. */
  intervalMs: 5 * second,
  slowDownMs: 5 * second,
  /** Requests kept at once. Each is a few hundred bytes. */
  total: 1000,
} as const

/** RFC 8628 §6.1: consonants only, so no code spells a word or holds letters that look alike. 20^8 codes. */
const letters = 'BCDFGHJKLMNPQRSTVWXZ'
const codeLength = 8

function newCode(): string {
  let code = ''
  while (code.length < codeLength) {
    for (const byte of crypto.getRandomValues(new Uint8Array(codeLength * 2))) {
      // 240 is the last multiple of 20 a byte holds; above it the first letters would come up more often.
      if (byte < 240 && code.length < codeLength) code += letters[byte % letters.length]
    }
  }
  return code
}
const shownCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`
/** However it was typed: small letters, spaces, no dash. */
const plainCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z]/g, '')

/**
 * One party for the limits. A network hands out IPv6 by the /64, so everything in one is one party:
 * otherwise a single machine is as many as it likes.
 */
export function sourceOf(ip: string): string {
  if (!ip.includes(':')) return ip
  const [head = '', tail] = (ip.split('%')[0] ?? '').split('::')
  const before = head ? head.split(':') : []
  const after = tail ? tail.split(':') : []
  const skipped = tail === undefined ? 0 : Math.max(0, 8 - before.length - after.length)
  const groups = [...before, ...Array<string>(skipped).fill('0'), ...after]
  return `${groups
    .slice(0, 4)
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':')}::/64`
}

type Stage =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'refused'; readonly by: UserId }
  | { readonly kind: 'approved'; readonly by: UserId; readonly agent: ApprovedAgent }
  | { readonly kind: 'connected'; readonly by: UserId; readonly tokenId: TokenId }

/** What a tool that came by the authorization address needs to be sent back (docs/decisions/43). */
export type ReturnTo = {
  readonly clientId: string
  readonly redirectUri: string
  /** How Aina was opened at the authorization address, which names itself this way (RFC 9207). */
  readonly issuer: string
  readonly state: string | null
  readonly challenge: string
}

/** How the token gets to whoever asked: asked for with a secret, or bought with a code brought back to it. */
type Reply =
  | { readonly kind: 'poll'; readonly secretHash: string; intervalMs: number; nextAt: number }
  /** `codeHash`: of the authorization code, which there is only once the request was approved. */
  | ({ readonly kind: 'return'; codeHash: string | null } & ReturnTo)

type Request = {
  readonly code: string
  readonly reply: Reply
  readonly claim: ConnectClaim
  readonly source: string
  readonly ip: string | null
  readonly at: number
  readonly expiresAt: number
  stage: Stage
}

export type Requested =
  | {
      readonly ok: true
      /** Only its hash is kept: whoever sent the request is the only one who can pick the token up. */
      readonly secret: string
      readonly code: string
      readonly expiresInMs: number
      readonly intervalMs: number
    }
  | Busy

type Busy = { readonly ok: false; readonly retryAfterMs: number }

export type Authorized = { readonly ok: true; readonly code: string } | Busy

type Token = { readonly kind: 'token'; readonly token: string; readonly expiresAt: string | null }

/** invalid: not a code of this client and address, or one used before, whose token is revoked now. */
export type Exchanged = Token | { readonly kind: 'invalid' }

/** gone: no such request, or it expired. spent: its token was handed over before, and is revoked now. */
export type Collected = Token | { readonly kind: 'waiting' | 'slow_down' | 'refused' | 'gone' | 'spent' }

/**
 * Agents asking to be connected, and what became of it. A person finds a request by its code, logged in,
 * and decides; the code alone opens nothing, it only says which request is meant. There are two ways to
 * ask. In the shape of OAuth's device authorization (RFC 8628, docs/decisions/18), the agent keeps a
 * secret, shows its person the code and asks with the secret until there is an answer. By OAuth's
 * authorization code (docs/decisions/43), a tool sends its person's browser here, and the approval sends
 * the browser back to it with a code that buys the token.
 *
 * The token is made when the agent picks it up, never at the approval, so there is no moment when one
 * lies here in the clear and none is left behind when nobody comes for it.
 *
 * Kept in memory: anyone can send a request without logging in, so none of it is worth a write. After a
 * restart the agent is told its request is gone and asks again. An agent approved just before is there
 * already, without a token; the next request can be connected to it.
 */
export function createConnections(aina: AinaDb, opts: { readonly limits: Limits; readonly now: () => Date }) {
  const { limits } = opts
  const clock = () => opts.now().getTime()
  const byCode = new Map<string, Request>()
  const bySecret = new Map<string, Request>()
  /** By the hash of the authorization code. Apart from the secrets, so neither is ever taken for the other. */
  const byGrant = new Map<string, Request>()

  const drop = (r: Request) => {
    byCode.delete(r.code)
    if (r.reply.kind === 'poll') bySecret.delete(r.reply.secretHash)
    else if (r.reply.codeHash !== null) byGrant.delete(r.reply.codeHash)
  }
  /** Every request lives equally long, so the ones to go are always at the front. */
  const sweep = () => {
    const now = clock()
    for (const r of byCode.values()) {
      if (!isPast(r.expiresAt, now)) return
      drop(r)
    }
  }

  /**
   * Room for one more. What goes when there is none is the oldest request of whoever has the most, so
   * one source sending many never pushes out somebody else's only one.
   */
  const makeRoom = (): boolean => {
    if (byCode.size < connectPolicy.total) return true
    const held = new Map<string, Request[]>()
    for (const r of byCode.values()) {
      if (r.stage.kind === 'approved') continue
      const of = held.get(r.source)
      if (of) of.push(r)
      else held.set(r.source, [r])
    }
    let most: Request[] = []
    for (const of of held.values()) if (of.length > most.length) most = of
    const [oldest] = most
    if (oldest) drop(oldest)
    return oldest !== undefined
  }

  const agentOf = (stage: Stage): AgentId | null => {
    if (stage.kind === 'approved') return stage.agent.agentId
    return stage.kind === 'connected' ? (aina.token(stage.tokenId)?.agentId ?? null) : null
  }
  const shown = (r: Request): Connection => ({
    ...r.claim,
    code: shownCode(r.code),
    ip: r.ip,
    requestedAt: new Date(r.at).toISOString(),
    expiresAt: new Date(r.expiresAt).toISOString(),
    stage: r.stage.kind,
    agentId: agentOf(r.stage),
    returnsTo: r.reply.kind === 'return' ? new URL(r.reply.redirectUri).host : null,
  })

  /** The request behind a code: open to everyone while it waits, then only to whoever dealt with it. */
  const find = (by: UserId, typed: string): Request | Exclude<ConnectAnswer, Connection> => {
    sweep()
    const taken = limits.take([{ kind: 'connectCode', id: by }])
    if (!taken.ok) return { retryAfterMs: taken.retryAfterMs }
    const r = byCode.get(plainCode(typed))
    if (!r || (r.stage.kind !== 'waiting' && r.stage.by !== by)) return null
    taken.refund()
    return r
  }
  const isRequest = (found: ReturnType<typeof find>): found is Request => found !== null && 'claim' in found

  /** A new authorization code for an approved request, in the address that takes it back. The one before is void. */
  const returnUrlOf = (r: Request): string | null => {
    const { reply } = r
    if (reply.kind !== 'return' || r.stage.kind !== 'approved') return null
    if (reply.codeHash !== null) byGrant.delete(reply.codeHash)
    const code = randomSecret()
    reply.codeHash = hashToken(code)
    byGrant.set(reply.codeHash, r)
    const state: Record<string, string> = reply.state === null ? {} : { state: reply.state }
    return withQuery(reply.redirectUri, { code, ...state, iss: reply.issuer })
  }

  const desk: ConnectDesk = {
    look(by, code) {
      const r = find(by, code)
      return isRequest(r) ? shown(r) : r
    },
    /** Nothing here waits, so of two people approving at once the second finds it dealt with. */
    approve(by, code, decide) {
      const r = find(by, code)
      if (!isRequest(r)) return r
      if (r.stage.kind === 'refused') return null
      if (r.stage.kind === 'waiting') {
        r.stage = { kind: 'approved', by, agent: aina.transaction(() => decide(r.claim)) }
      }
      return { ...shown(r), returnUrl: returnUrlOf(r) }
    },
    refuse(by, code) {
      const r = find(by, code)
      if (!isRequest(r)) return r
      if (r.stage.kind === 'waiting') r.stage = { kind: 'refused', by }
      return r.stage.kind === 'refused' ? shown(r) : null
    },
  }

  /** Keeps one more request, unless this source has asked for too many or there is no room. */
  const add = (claim: ConnectClaim, ip: string | null, reply: Reply): { ok: true; request: Request } | Busy => {
    sweep()
    const key: LimitKey = ip ? { kind: 'connect', id: sourceOf(ip) } : { kind: 'connectShared', id: 'unknown' }
    const taken = limits.take([key])
    if (!taken.ok) return { ok: false, retryAfterMs: taken.retryAfterMs }
    if (!makeRoom()) return { ok: false, retryAfterMs: connectPolicy.lifetimeMs }
    let code = newCode()
    while (byCode.has(code)) code = newCode()
    const at = clock()
    const expiresAt = at + connectPolicy.lifetimeMs
    const r: Request = { code, reply, claim, source: key.id, ip, at, expiresAt, stage: { kind: 'waiting' } }
    byCode.set(code, r)
    return { ok: true, request: r }
  }

  /** The token of an approved request, made for this one answer and not kept. */
  const handOver = (r: Request, { by, agent }: Extract<Stage, { kind: 'approved' }>): Token | null => {
    // The person may have been disabled, or have taken the agent back, since they approved it.
    if (aina.user(by)?.disabled !== false || aina.agent(agent.agentId)?.revoked !== false) {
      r.stage = { kind: 'refused', by }
      return null
    }
    const { tokenId, token } = issueAgentToken(aina, agent.agentId, {
      name: agent.tokenName,
      ...(agent.tokenExpiresAt === null ? {} : { expiresAt: agent.tokenExpiresAt }),
    })
    r.stage = { kind: 'connected', by, tokenId }
    return { kind: 'token', token, expiresAt: agent.tokenExpiresAt }
  }

  return {
    desk,
    sweep,

    request(claim: ConnectClaim, ip: string | null): Requested {
      const secret = randomSecret()
      const { lifetimeMs, intervalMs } = connectPolicy
      const added = add(claim, ip, { kind: 'poll', secretHash: hashToken(secret), intervalMs, nextAt: 0 })
      if (!added.ok) return added
      bySecret.set(hashToken(secret), added.request)
      return { ok: true, secret, code: shownCode(added.request.code), expiresInMs: lifetimeMs, intervalMs }
    },

    /** A tool that sent its person's browser here. The caller has checked where it asks to be sent back. */
    authorize(claim: ConnectClaim, ip: string | null, to: ReturnTo): Authorized {
      const added = add(claim, ip, { kind: 'return', ...to, codeHash: null })
      return added.ok ? { ok: true, code: shownCode(added.request.code) } : added
    },

    /** The agent asking how its request stands. */
    collect(secret: string): Collected {
      sweep()
      const r = bySecret.get(hashToken(secret))
      if (r?.reply.kind !== 'poll') return { kind: 'gone' }
      const now = clock()
      switch (r.stage.kind) {
        case 'waiting': {
          const early = now < r.reply.nextAt
          if (early) r.reply.intervalMs += connectPolicy.slowDownMs
          r.reply.nextAt = now + r.reply.intervalMs
          return { kind: early ? 'slow_down' : 'waiting' }
        }
        case 'refused':
          return { kind: 'refused' }
        case 'approved':
          return handOver(r, r.stage) ?? { kind: 'refused' }
        // Someone else may hold the first answer, or it never arrived. Either way nobody should use it.
        case 'connected':
          aina.revokeToken(r.stage.tokenId)
          return { kind: 'spent' }
      }
    },

    /**
     * A tool trading its authorization code. Nothing changes unless the client, the address and the PKCE
     * verifier are all the request's own, so whoever only picked up the code cannot spoil it either.
     */
    exchange(input: { code: string; clientId: string; redirectUri: string; verifier: string }): Exchanged {
      sweep()
      const r = byGrant.get(hashToken(input.code))
      if (
        r?.reply.kind !== 'return' ||
        r.reply.clientId !== input.clientId ||
        r.reply.redirectUri !== input.redirectUri ||
        !verifies(input.verifier, r.reply.challenge)
      ) {
        return { kind: 'invalid' }
      }
      if (r.stage.kind === 'approved') return handOver(r, r.stage) ?? { kind: 'invalid' }
      if (r.stage.kind === 'connected') aina.revokeToken(r.stage.tokenId)
      return { kind: 'invalid' }
    },
  }
}

export type Connections = ReturnType<typeof createConnections>
