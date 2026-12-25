/**
 * The services an app's server side may have aina call for it (docs/decisions/28): `connect` in its
 * aina.json, and what of it the project's owner agrees to.
 */

export type ConnectionKey = {
  /** `each`: everyone brings their own. `project`: the owner pastes one for everybody. */
  readonly of: 'each' | 'project'
  /** In lower case. */
  readonly header: string
  /** Written before the key in that header, such as `Bearer `. */
  readonly prefix: string
}
/**
 * Whose username and password of the password manager it signs in with (docs/decisions/65). `each`: everyone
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
    }
  | { readonly key: null; readonly login: ConnectionLogin }
)
export type Connections = Readonly<Record<string, AppConnection>>

/** Everything of a connection in one order: a key is pasted, or a login chosen, for the one that was on the screen. */
export const connectionDetail = ({ url, key, write, login }: AppConnection): string =>
  JSON.stringify([url, key?.of ?? null, key?.header ?? null, key?.prefix ?? null, write, ...(login ? [login] : [])])

export const connectionOf = (declared: Connections | undefined, name: string): AppConnection | undefined =>
  declared && Object.hasOwn(declared, name) ? declared[name] : undefined
