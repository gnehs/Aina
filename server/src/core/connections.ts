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
export type AppConnection = {
  /** `http(s)://host[:port]` and nothing below it, as a URL parser writes it. */
  readonly url: string
  readonly key: ConnectionKey | null
  /** Whether more than GET and HEAD may be sent. */
  readonly write: boolean
}
export type Connections = Readonly<Record<string, AppConnection>>

/** All an owner agrees to, in one order: a connection whose text differs has not been agreed to. */
export const connectionDetail = ({ url, key, write }: AppConnection): string =>
  JSON.stringify([url, key?.of ?? null, key?.header ?? null, key?.prefix ?? null, write])

/** Reads back what `connectionDetail` wrote. */
export function connectionIn(detail: string): AppConnection {
  const [url, of, header, prefix, write] = JSON.parse(detail) as [
    string,
    ConnectionKey['of'] | null,
    string,
    string,
    boolean,
  ]
  return { url, key: of && { of, header, prefix }, write }
}

export const connectionOf = (declared: Connections | undefined, name: string): AppConnection | undefined =>
  declared && Object.hasOwn(declared, name) ? declared[name] : undefined
