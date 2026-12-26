/**
 * The services an app's server side may have aina call for it (docs/decisions/28): `connect` in its
 * aina.json, and what of it the project's owner agrees to.
 */
import { defaultLoginFields } from './secret-fields'

export type ConnectionKey = {
  /** `each`: everyone brings their own. `project`: the owner pastes one for everybody. */
  readonly of: 'each' | 'project'
  /** In lower case. */
  readonly header: string
  /** Written before the key in that header, such as `Bearer `. */
  readonly prefix: string
}
/**
 * Whose item of the password manager it signs in with (docs/decisions/65). `each`: everyone
 * chooses one of their own. `project`: the owner chooses one for everybody.
 */
export type ConnectionLogin = 'each' | 'project'
export type AppConnection = {
  /** `http(s)://host[:port]` and nothing below it, as a URL parser writes it. */
  readonly url: string
  /** Whether more than GET and HEAD may be sent. */
  readonly write: boolean
} & (
  | {
      readonly key: ConnectionKey | null
      /** Builds from before there were logins do not have this. */
      readonly login?: undefined
      readonly fields?: undefined
    }
  | {
      readonly key: null
      readonly login: ConnectionLogin
      /** By name, those it may send: no other field of the item is. Left out as in the aina.json. */
      readonly fields?: readonly string[] | undefined
    }
)
export type Connections = Readonly<Record<string, AppConnection>>

/** Everything of a connection in one order: a key is pasted, or a login chosen, for the one that was on the screen. */
export const connectionDetail = ({ url, key, write, login, fields }: AppConnection): string =>
  JSON.stringify([
    ...[url, key?.of ?? null, key?.header ?? null, key?.prefix ?? null, write],
    // At the end and only where they are declared, so what was agreed to before there were any still holds.
    ...(login ? [login] : []),
    ...(fields ? [fields] : []),
  ])

export const loginFieldsOf = ({ fields }: AppConnection): readonly string[] => fields ?? defaultLoginFields

export const connectionOf = (declared: Connections | undefined, name: string): AppConnection | undefined =>
  declared && Object.hasOwn(declared, name) ? declared[name] : undefined

/** A connection as far as what it still waits for goes: what `apps.connections` answers. */
export type ConnectionNow = {
  /** Whether it may be reached: the owner said yes, no, or nothing yet. */
  readonly reach: 'open' | 'closed' | 'new'
  readonly login: { readonly of: ConnectionLogin; readonly state: 'none' | 'set' | 'stale' } | null
  readonly key: { readonly of: 'each' | 'project' } | null
  readonly yourKey: 'none' | 'set' | 'read_only' | 'stale' | null
  readonly sharedKey: 'none' | 'set' | 'read_only' | 'stale' | null
}

/**
 * What this person is the one to give, when the app is without it: there is none, or what was given no longer
 * counts. Null also while the address is one they cannot give it for: the owner said no, or has not yet.
 */
function missing(c: ConnectionNow, owner: boolean) {
  if (c.reach === 'closed' || (!owner && c.reach !== 'open')) return null
  const of = c.login?.of ?? c.key?.of
  if (of !== 'each' && !(of === 'project' && owner)) return null
  const state = c.login?.state ?? (of === 'each' ? c.yourKey : c.sharedKey)
  if (state !== 'none' && state !== 'stale') return null
  return { what: c.login ? ('login' as const) : ('key' as const), shared: of === 'project', stale: state === 'stale' }
}

/** Everything this person is the one to give. `owner`: of the project, while it can still be changed. */
export function needsOfConnections<C extends ConnectionNow>(connections: readonly C[], owner: boolean) {
  return connections.flatMap((connection) => {
    const m = missing(connection, owner)
    return m ? [{ connection, ...m }] : []
  })
}
