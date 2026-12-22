import type { Grantee, Session } from '../core/actor'
import type { AinaDb } from '../store/aina-db'
import { sessionOfLogin } from './logins'
import { sessionOfToken } from './session'

/**
 * A stored Grantee → the Session it would have now, or null. It runs every check a request with that
 * cookie or token would: a login that ended or expired, a disabled person, a revoked token or agent all
 * give null, so whatever was handed out in its name stops working at once.
 */
export function resumeSession(aina: AinaDb, g: Grantee, now: Date = new Date()): Session | null {
  const via = { kind: g.via }
  if (g.kind === 'token') {
    const token = aina.token(g.tokenId)
    return token && sessionOfToken(aina, token, via, now)
  }
  const login = aina.loginsOf(g.userId).find((l) => l.id === g.loginId)
  return login ? sessionOfLogin(aina, login, via, now) : null
}
