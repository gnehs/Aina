import { mintSession, type Session } from '../core/actor'
import type { AppPlace, AppScope } from '../core/apps'
import type { BuildId, NodeId } from '../core/ids'
import { isPast } from '../core/time'
import type { AinaDb } from '../store/aina-db'
import { randomSecret, sessionOfLogin } from './logins'
import { hashToken } from './session'

const hour = 60 * 60_000
export const appPolicy = {
  codeMs: 60_000,
  /** The login behind it can end sooner, and then this ends with it. */
  sessionMs: 7 * 24 * hour,
  previewMs: 12 * hour,
} as const

/** What the platform knows about the app at a place, for one person at this moment. null: nothing they may open. */
export type ResolveApp<A> = (session: Session, label: string, build: BuildId | null) => A | null
type Resolved = { readonly nodeId: NodeId; readonly scope: AppScope }

/**
 * How a login at Aina becomes a login at an app's own address, where Aina's cookie never goes.
 * The app's address keeps a random state in a cookie and sends the person to Aina with its hash; Aina,
 * which knows them, answers with a code good for one minute and one use; the app's address trades it
 * for a cookie of its own, and only in the browser that has the state. That cookie opens this one app.
 */
export function createAppAuth(aina: AinaDb, now: () => Date) {
  const iso = (ms: number) => new Date(now().getTime() + ms).toISOString()
  return {
    state() {
      const secret = randomSecret()
      return { secret, hash: hashToken(secret) }
    },

    issueCode(session: Session, label: string, build: BuildId | null, stateHash: string): string | null {
      const { actor } = session
      if (actor.kind !== 'human' || session.via.kind !== 'web') return null
      const code = randomSecret()
      const facts = { loginId: actor.loginId, userId: actor.userId, label, buildId: build, stateHash }
      aina.apps.insertSession('code', hashToken(code), { ...facts, expiresAt: iso(appPolicy.codeMs) }, iso(0))
      return code
    },

    /** Code and state → the app's cookie, or null: used, late, for another address, or from another browser. */
    redeem(place: AppPlace, code: string, state: string): { secret: string; maxAge: number } | null {
      const found = aina.apps.takeCode(hashToken(code))
      if (!found || isPast(found.expiresAt, now().getTime())) return null
      if (found.label !== place.label || (found.buildId !== null) !== place.preview) return null
      if (found.stateHash !== hashToken(state)) return null
      const life = place.preview ? appPolicy.previewMs : appPolicy.sessionMs
      const secret = randomSecret()
      const session = { ...found, stateHash: null, expiresAt: iso(life) }
      aina.apps.insertSession('session', hashToken(secret), session, iso(0))
      return { secret, maxAge: Math.floor(life / 1000) }
    },

    /**
     * The app's cookie → the person's Session, narrowed to this app. Everything is asked again each
     * time: whether the login still stands, whether they may still open the project, what is live now
     * and what that version declared.
     */
    open<A extends Resolved>(
      place: AppPlace,
      secret: string,
      resolve: ResolveApp<A>,
    ): { session: Session; app: A } | null {
      const s = aina.apps.session(hashToken(secret))
      if (!s || isPast(s.expiresAt, now().getTime())) return null
      if (s.label !== place.label || (s.buildId !== null) !== place.preview) return null
      const login = aina.loginsOf(s.userId).find((l) => l.id === s.loginId)
      const person = login ? sessionOfLogin(aina, login, { kind: 'web' }, now()) : null
      const app = person && resolve(person, s.label, s.buildId)
      if (!person || !app) return null
      return { session: mintSession(person.actor, { kind: 'app', appId: app.nodeId }, app.scope), app }
    },

    /** An agent that tries a page out: itself, narrowed to the app the same way a person is. */
    asAgent<A extends Resolved>(
      session: Session,
      label: string,
      build: BuildId | null,
      resolve: ResolveApp<A>,
    ): { session: Session; app: A } | null {
      const { actor } = session
      const app = actor.kind === 'agent' ? resolve(session, label, build) : null
      return app && { session: mintSession(actor, { kind: 'app', appId: app.nodeId }, app.scope), app }
    },
  }
}
export type AppAuth = ReturnType<typeof createAppAuth>
