import type { ApprovedAgent, ConnectAnswer, ConnectClaim, ConnectDesk, Connection } from '../core/connect'
import type { AgentId, TokenId, UserId } from '../core/ids'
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

type Request = {
  readonly code: string
  readonly secretHash: string
  readonly claim: ConnectClaim
  readonly source: string
  readonly ip: string | null
  readonly at: number
  readonly expiresAt: number
  intervalMs: number
  /** The agent may ask again from here on. */
  nextAt: number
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
  | { readonly ok: false; readonly retryAfterMs: number }

/** gone: no such request, or it expired. spent: its token was handed over before, and is revoked now. */
export type Collected =
  | { readonly kind: 'token'; readonly token: string; readonly expiresAt: string | null }
  | { readonly kind: 'waiting' | 'slow_down' | 'refused' | 'gone' | 'spent' }

/**
 * Agents asking to be connected, and what became of it (docs/decisions/18), in the shape of OAuth's
 * device authorization (RFC 8628). The agent keeps a secret and shows its person a code; the person
 * finds the request by that code, logged in, and decides; the agent asks with the secret until there is
 * an answer. The code alone opens nothing: it only says which request is meant.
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

  const drop = (r: Request) => {
    byCode.delete(r.code)
    bySecret.delete(r.secretHash)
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
      return shown(r)
    },
    refuse(by, code) {
      const r = find(by, code)
      if (!isRequest(r)) return r
      if (r.stage.kind === 'waiting') r.stage = { kind: 'refused', by }
      return r.stage.kind === 'refused' ? shown(r) : null
    },
  }

  return {
    desk,
    sweep,

    request(claim: ConnectClaim, ip: string | null): Requested {
      sweep()
      const key: LimitKey = ip ? { kind: 'connect', id: sourceOf(ip) } : { kind: 'connectShared', id: 'unknown' }
      const taken = limits.take([key])
      if (!taken.ok) return { ok: false, retryAfterMs: taken.retryAfterMs }
      if (!makeRoom()) return { ok: false, retryAfterMs: connectPolicy.lifetimeMs }
      let code = newCode()
      while (byCode.has(code)) code = newCode()
      const secret = randomSecret()
      const at = clock()
      const { lifetimeMs, intervalMs } = connectPolicy
      const r: Request = {
        code,
        secretHash: hashToken(secret),
        claim,
        source: key.id,
        ip,
        at,
        expiresAt: at + lifetimeMs,
        intervalMs,
        nextAt: 0,
        stage: { kind: 'waiting' },
      }
      byCode.set(code, r)
      bySecret.set(r.secretHash, r)
      return { ok: true, secret, code: shownCode(code), expiresInMs: lifetimeMs, intervalMs }
    },

    /** The agent asking how its request stands. The token is made for this one answer and not kept. */
    collect(secret: string): Collected {
      sweep()
      const r = bySecret.get(hashToken(secret))
      if (!r) return { kind: 'gone' }
      const now = clock()
      switch (r.stage.kind) {
        case 'waiting': {
          const early = now < r.nextAt
          if (early) r.intervalMs += connectPolicy.slowDownMs
          r.nextAt = now + r.intervalMs
          return { kind: early ? 'slow_down' : 'waiting' }
        }
        case 'refused':
          return { kind: 'refused' }
        case 'approved': {
          const { by, agent } = r.stage
          // The person may have been disabled, or have taken the agent back, since they approved it.
          if (aina.user(by)?.disabled !== false || aina.agent(agent.agentId)?.revoked !== false) {
            r.stage = { kind: 'refused', by }
            return { kind: 'refused' }
          }
          const { tokenId, token } = issueAgentToken(aina, agent.agentId, {
            name: agent.tokenName,
            ...(agent.tokenExpiresAt === null ? {} : { expiresAt: agent.tokenExpiresAt }),
          })
          r.stage = { kind: 'connected', by, tokenId }
          return { kind: 'token', token, expiresAt: agent.tokenExpiresAt }
        }
        // Someone else may hold the first answer, or it never arrived. Either way nobody should use it.
        case 'connected':
          aina.revokeToken(r.stage.tokenId)
          return { kind: 'spent' }
      }
    },
  }
}

export type Connections = ReturnType<typeof createConnections>
