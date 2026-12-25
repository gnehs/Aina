/** Reads `connect` of an aina.json: which services aina may be asked to call for the app (docs/decisions/28, 65). */
import type { AppConnection, Connections } from '../core/connections'
import { isHeaderName, overridesMethod, reservedHeader } from '../core/headers'
import { z } from '../core/schema'
import { secretLimits } from '../core/secret-fields'
import { text } from '../core/text'

export const connectLimits = { connections: 10, url: 300, prefix: 40 } as const

const connection = z.strictObject({
  url: z.string().max(connectLimits.url),
  key: z.enum(['each', 'project']).optional(),
  header: z.string().max(100).optional(),
  prefix: z.string().max(connectLimits.prefix).optional(),
  login: z.enum(['each', 'project']).optional(),
  fields: z.array(z.string().max(secretLimits.fieldNameChars)).optional(),
  write: z.boolean().default(false),
})
export const ConnectSchema = z.record(z.string(), connection).default({})

/** `env` has these already, so no connection can be called one of them. */
const taken = new Set([
  'database',
  'sql',
  'readDoc',
  'readSheet',
  'sheetTabs',
  'writeSheet',
  'listFiles',
  'readFile',
  'me',
  'then',
])
const isName = (name: string) => /^[a-z][A-Za-z0-9_]{0,39}$/.test(name) && !taken.has(name) && !(name in {})

const areFields = (names: readonly string[]) =>
  names.length > 0 &&
  names.length <= secretLimits.connectionFields &&
  new Set(names).size === names.length &&
  names.every((n) => n !== '' && n === n.trim() && !/\p{Cc}/u.test(n))

/** Scheme, host and port: a path would suggest that the app is kept to it, and it is not. */
function originOf(raw: string): string | null {
  if (/[\s\\?#]/.test(raw) || !/^https?:\/\/[^/]+\/?$/i.test(raw) || !URL.canParse(raw)) return null
  const url = new URL(raw)
  return url.username || url.password || url.hostname.endsWith('.') ? null : url.origin
}

export function readConnect(
  declared: z.output<typeof ConnectSchema>,
): { readonly connect: Connections } | { readonly problems: readonly { name: string; message: string }[] } {
  const t = text.apps.build.connect
  const problems: { name: string; message: string }[] = []
  const read: [string, AppConnection][] = []
  const entries = Object.entries(declared)
  if (entries.length > connectLimits.connections) {
    problems.push({ name: 'connect', message: t.tooMany(connectLimits.connections) })
  }
  for (const [name, c] of entries) {
    const wrong = (message: string) => problems.push({ name, message })
    if (!isName(name)) wrong(t.name(name))
    const url = originOf(c.url)
    if (!url) wrong(t.url(name))
    const { key: of, header, prefix, login, fields, write } = c
    if (!of && (header !== undefined || prefix !== undefined)) wrong(t.headerWithoutKey(name))
    if (of && !(header && isHeaderName(header) && !reservedHeader(header) && !overridesMethod(header))) {
      wrong(t.header(name))
    }
    if (prefix !== undefined && !/^[\x20-\x7e]*$/.test(prefix)) wrong(t.prefix(name))
    const key = of && header ? { of, header: header.toLowerCase(), prefix: prefix ?? '' } : null
    if (login && of) wrong(t.keyAndLogin(name))
    // Signing in sends a body.
    if (login && !write) wrong(t.loginWithoutWrite(name))
    if (fields && !login) wrong(t.fieldsWithoutLogin(name))
    if (fields && !areFields(fields)) wrong(t.fields(name, secretLimits.connectionFields))
    if (url)
      read.push([name, login ? { url, key: null, login, ...(fields && { fields }), write } : { url, key, write }])
  }
  return problems.length ? { problems } : { connect: Object.fromEntries(read) }
}
