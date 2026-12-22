import type { LoginId } from '../core/ids'
import type { SettingId } from '../core/settings'
import { isPast } from '../core/time'
import type { AinaDb } from '../store/aina-db'
import { randomSecret } from './logins'
import type { Probe } from './oidc'
import {
  createSso,
  draftOf,
  type Returning,
  type Sso,
  type SsoConfig,
  type SsoOptions,
  type SsoOutcome,
  ssoPolicy,
  type Tried,
} from './sso'

export type SettingChanges = ReadonlyMap<SettingId, string | null>
type Draft = {
  readonly sso: Sso
  /** Only the login that made it may use it. */
  readonly loginId: LoginId
  readonly changes: SettingChanges
  readonly expiresAt: number
  tried: Tried | null
}
const maxDrafts = 20

/**
 * SSO with the settings of this moment. They change while people are at the identity service: one who
 * comes back to other settings is told to start over. Settings that are not saved can be tried with a real
 * login first. Such a draft lives in memory only, and a login with it changes nothing.
 */
export function createSsoNow(aina: AinaDb, configNow: () => SsoConfig | null, opts: SsoOptions) {
  let current: { readonly key: string; readonly sso: Sso | null } | null = null
  const drafts = new Map<string, Draft>()

  function now(): Sso | null {
    const config = configNow()
    const key = JSON.stringify(config)
    if (current?.key !== key) current = { key, sso: config && createSso(aina, config, opts) }
    return current.sso
  }
  function draft(id: string, loginId: LoginId | null): Draft | null {
    const found = drafts.get(id)
    return found && found.loginId === loginId && !isPast(found.expiresAt, Date.now()) ? found : null
  }

  return {
    now,
    /** `origin`: where the person has Aina open, so where the identity service would send them back. */
    probe: (config: SsoConfig, origin: string): Promise<Probe> =>
      createSso(aina, config, opts).probe(`${origin}/auth/sso/callback`),

    begin(config: SsoConfig, changes: SettingChanges, loginId: LoginId): string {
      for (const [id, d] of drafts) if (isPast(d.expiresAt, Date.now()) || d.loginId === loginId) drafts.delete(id)
      const [oldest] = drafts.keys()
      if (oldest && drafts.size >= maxDrafts) drafts.delete(oldest)
      const id = randomSecret()
      const made: Draft = {
        sso: createSso(aina, config, {
          ...opts,
          onTried: (found) => {
            made.tried = found
          },
        }),
        loginId,
        changes,
        expiresAt: Date.now() + ssoPolicy.flowMs,
        tried: null,
      }
      drafts.set(id, made)
      return id
    },
    draft,
    drop: (id: string) => drafts.delete(id),

    async complete(query: URLSearchParams, from: Returning): Promise<SsoOutcome | null> {
      const id = draftOf(aina, from.flow)
      if (id === null) return (await now()?.complete(query, from)) ?? null
      const found = draft(id, from.login?.id ?? null)
      return found ? found.sso.complete(query, from) : { ok: false, to: '/admin/login', reason: 'expired' }
    },
  }
}
export type SsoNow = ReturnType<typeof createSsoNow>
