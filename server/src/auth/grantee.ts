import type { Grantee, Session, Via } from '../core/actor'
import type { AinaDb } from '../store/aina-db'
import { sessionOfLogin } from './logins'
import { sessionOfToken } from './session'

/**
 * A stored Grantee → the Session it would have now, or null. It runs every check a request with that
 * cookie or token would: a login that ended or expired, a disabled person, a revoked token or agent all
 * give null, so whatever was handed out in its name stops working at once. `via` when it comes back another way
 * than it was handed out: the git of a command someone started.
 */
export function resumeSession(
  aina: AinaDb,
  g: Grantee,
  now: Date = new Date(),
  via: Via = { kind: g.via },
): Session | null {
  if (g.kind === 'token') {
    const token = aina.token(g.tokenId)
    return token && sessionOfToken(aina, token, via, now)
  }
  const login = aina.loginsOf(g.userId).find((l) => l.id === g.loginId)
  return login ? sessionOfLogin(aina, login, via, now) : null
}
