import type { Directory, DirectoryRefusal } from '../auth/directory'
import { z } from '../core/schema'
import { text } from '../core/text'

/**
 * SCIM 2.0 (RFC 7643, 7644) for the identity service: Users and Groups. Wire format only; what a
 * change means is auth/directory.ts. Attributes Aina has no use for are ignored, in a PATCH too: some
 * services send them along with the change that turns someone off, and that change must not be lost.
 */
const contentType = 'application/scim+json; charset=utf-8'
const schemaOf = {
  User: 'urn:ietf:params:scim:schemas:core:2.0:User',
  Group: 'urn:ietf:params:scim:schemas:core:2.0:Group',
  list: 'urn:ietf:params:scim:api:messages:2.0:ListResponse',
  error: 'urn:ietf:params:scim:api:messages:2.0:Error',
  config: 'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig',
} as const
const maxPage = 1000

type ScimType = 'invalidFilter' | 'invalidPath' | 'invalidSyntax' | 'invalidValue' | 'mutability' | 'uniqueness'
class ScimError extends Error {
  constructor(
    readonly status: number,
    readonly scimType: ScimType | null,
    detail: string,
  ) {
    super(detail)
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': contentType, 'cache-control': 'no-store', ...headers },
  })
const errorBody = (status: number, scimType: ScimType | null, detail: string) => ({
  schemas: [schemaOf.error],
  status: String(status),
  ...(scimType ? { scimType } : {}),
  detail,
})

const refusals: Readonly<Record<DirectoryRefusal, () => ScimError>> = {
  not_found: () => new ScimError(404, null, text.scim.notFound),
  exists: () => new ScimError(409, 'uniqueness', text.scim.exists),
  // Not 403, which reads as a wrong token: the token is fine, the site's state is in the way.
  last_admin: () => new ScimError(409, null, text.scim.lastAdmin),
  unknown_member: () => new ScimError(400, 'invalidValue', text.scim.unknownMember),
  token_limited: () => new ScimError(403, null, text.scim.tokenLimited),
  unauthorized: () => new ScimError(401, null, text.scim.unauthorized),
}
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; reason: DirectoryRefusal }): T => {
  if (!r.ok) throw refusals[r.reason]()
  return r.value
}

/** Clients leave a value out or send null to say the same thing. */
const optional = <T>(schema: z.ZodType<T>) =>
  schema
    .nullish()
    .transform((v) => v ?? undefined)
    .optional()
/** Some clients write booleans as "True" and "False". */
const flag = z.union([
  z.boolean(),
  z
    .string()
    .toLowerCase()
    .pipe(z.enum(['true', 'false']))
    .transform((v) => v === 'true'),
])
const shortText = z.string().max(256)
const UserSchema = z.object({
  externalId: optional(z.string().min(1).max(255)),
  userName: z.string().trim().min(1).max(256),
  name: optional(z.object({ givenName: optional(shortText), familyName: optional(shortText) })),
  displayName: optional(shortText),
  active: optional(flag),
  emails: optional(
    z.array(z.object({ value: z.string().max(320), type: optional(shortText), primary: optional(flag) })).max(20),
  ),
})
const GroupSchema = z.object({
  externalId: optional(z.string().min(1).max(255)),
  displayName: z.string().min(1).max(256),
  members: optional(z.array(z.object({ value: z.string() })).max(100_000)),
})
const PatchSchema = z.object({
  Operations: z
    .array(
      z.object({
        op: z
          .string()
          .toLowerCase()
          .pipe(z.enum(['add', 'replace', 'remove'])),
        path: z.string().max(512).optional(),
        value: z.unknown().optional(),
      }),
    )
    .min(1)
    .max(1000),
})
type Operation = z.infer<typeof PatchSchema>['Operations'][number]
type Doc = Record<string, unknown>

const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body)
  if (r.success) return r.data
  const issue = r.error.issues[0]
  throw new ScimError(400, 'invalidValue', text.scim.invalidValue(issue?.path.join('.') || '(root)'))
}
const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The value inside a filter's quotes, which are JSON's. */
const unquote = (quoted: string, scimType: ScimType): string => {
  try {
    return String(JSON.parse(quoted))
  } catch {
    throw new ScimError(400, scimType, text.scim.invalidValue(quoted.slice(0, 200)))
  }
}

/** `attribute eq "value"`, the one filter clients need to find what they made. */
function filterOf<T>(filter: string | null, attributes: Readonly<Record<string, (item: T) => string | null>>) {
  if (filter === null) return () => true
  const m = filter.match(/^\s*([A-Za-z]+)\s+eq\s+("(?:[^"\\]|\\.)*")\s*$/i)
  const read = Object.entries(attributes).find(([name]) => name.toLowerCase() === m?.[1]?.toLowerCase())
  if (!m || !read)
    throw new ScimError(400, 'invalidFilter', text.scim.invalidFilter(text.joins.list(Object.keys(attributes))))
  const wanted = unquote(m[2] ?? '', 'invalidFilter')
  // userName is case-insensitive (RFC 7643 §4.1.1); ids are not.
  const fold = (s: string | null) => (read[0] === 'userName' ? (s?.toLowerCase() ?? null) : s)
  return (item: T) => fold(read[1](item)) === fold(wanted)
}

function page<T>(url: URL, all: readonly T[], shape: (item: T) => unknown) {
  const number = (name: string, fallback: number) => {
    const n = Number(url.searchParams.get(name) ?? fallback)
    if (!Number.isInteger(n)) throw new ScimError(400, 'invalidValue', text.scim.invalidValue(name))
    return n
  }
  const start = Math.max(1, number('startIndex', 1))
  const count = Math.min(maxPage, Math.max(0, number('count', 100)))
  const items = all.slice(start - 1, start - 1 + count)
  return json(200, {
    schemas: [schemaOf.list],
    totalResults: all.length,
    startIndex: start,
    itemsPerPage: items.length,
    Resources: items.map(shape),
  })
}

/** Attributes that are only for show. A part of one that Aina does not keep is ignored like any other. */
const profile = ['name', 'displayName', 'emails']

/**
 * Applies PATCH operations to the attributes in `allowed` and passes over the rest; the result is checked
 * like a whole replacement. A path into anything but a profile must be one Aina understands, so what
 * decides who may be here is never passed over.
 */
function patched(current: Doc, operations: readonly Operation[], allowed: readonly string[]): Doc {
  const doc = structuredClone(current)
  const bad = (path: string) => new ScimError(400, 'invalidPath', text.scim.invalidPath(path.slice(0, 200)))
  const set = (rawPath: string, op: Operation['op'], value: unknown) => {
    const path = rawPath.replace(/^urn:ietf:params:scim:schemas:core:2\.0:(User|Group):/, '')
    const member = path.match(/^members\[\s*value\s+eq\s+("(?:[^"\\]|\\.)*")\s*\]$/i)?.[1]
    const [first = ''] = path.match(/^[^.[:]*/) ?? []
    const attribute = allowed.find((a) => a.toLowerCase() === first.toLowerCase())
    if (!attribute) return
    const inside = member ? '' : path.slice(first.length)
    const part =
      attribute === 'name'
        ? ['givenName', 'familyName'].find((p) => `.${p}`.toLowerCase() === inside.toLowerCase())
        : undefined
    if (inside && !part) {
      if (profile.includes(attribute)) return
      throw bad(rawPath)
    }
    if (member && op !== 'remove') throw bad(rawPath)
    const members = Array.isArray(doc.members) ? doc.members.filter(isDoc) : []
    if (attribute === 'members' && (op !== 'replace' || member)) {
      if (op === 'add' && value === undefined) throw bad(rawPath)
      const given = member ? [{ value: unquote(member, 'invalidPath') }] : value === undefined ? null : [value].flat()
      const ids = new Set(given?.flatMap((m) => (isDoc(m) ? [m.value] : [])))
      const others = members.filter((m) => given !== null && !ids.has(m.value))
      doc.members = op === 'add' ? [...others, ...(given ?? [])] : others
    } else if (part) {
      doc.name = { ...(isDoc(doc.name) ? doc.name : {}), [part]: op === 'remove' ? undefined : value }
    } else {
      doc[attribute] = op === 'remove' ? undefined : value
    }
  }
  for (const { op, path, value } of operations) {
    if (path !== undefined) set(path, op, value)
    else if (op !== 'remove' && isDoc(value)) for (const [k, v] of Object.entries(value)) set(k, op, v)
    else throw bad('')
  }
  return doc
}

/** `directory` is null when the request does not carry the SCIM token, or SSO is not set up. */
export async function handleScimRequest(
  directory: Directory | null,
  request: Request,
  siteUrl: string,
): Promise<Response> {
  if (!directory) return json(401, errorBody(401, null, text.scim.unauthorized))
  const url = new URL(request.url)
  const [, , , resource = '', id, ...rest] = url.pathname.split('/')
  const { method } = request
  const base = `${siteUrl}/scim/v2`

  const meta = (kind: 'User' | 'Group', item: { id: string; createdAt: string; updatedAt: string }) => ({
    resourceType: kind,
    created: item.createdAt,
    lastModified: item.updatedAt,
    location: `${base}/${kind}s/${item.id}`,
  })
  type Person = ReturnType<Directory['people']>[number]
  type Group = ReturnType<Directory['groups']>[number]
  /** A client compares this with what it would send, and writes again when they differ: values go back as they came. */
  const user = (p: Person) => ({
    schemas: [schemaOf.User],
    id: p.id,
    externalId: p.externalId,
    userName: p.userName,
    ...p.attributes,
    active: p.active,
    meta: meta('User', p),
  })
  const group = (g: Group) => ({
    schemas: [schemaOf.Group],
    id: g.id,
    ...(g.externalId ? { externalId: g.externalId } : {}),
    displayName: g.displayName,
    members: g.members.map((value) => ({ value })),
    meta: meta('Group', g),
  })
  const body = async (): Promise<unknown> => {
    try {
      return await request.json()
    } catch {
      throw new ScimError(400, 'invalidSyntax', text.scim.invalidSyntax)
    }
  }

  const users = async (): Promise<Response> => {
    const input = (raw: unknown, before: Person | null) => {
      const {
        externalId = before?.externalId,
        userName,
        active = before?.active ?? true,
        ...attributes
      } = parse(UserSchema, raw)
      if (!externalId) throw new ScimError(400, 'invalidValue', text.scim.externalIdRequired)
      if (before && externalId !== before.externalId) throw new ScimError(400, 'mutability', text.scim.externalIdFixed)
      return { externalId, userName, active, attributes }
    }
    if (id === undefined) {
      if (method === 'GET') {
        const matches = filterOf<Person>(url.searchParams.get('filter'), {
          userName: (p) => p.userName,
          externalId: (p) => p.externalId,
          id: (p) => p.id,
        })
        return page(url, directory.people().filter(matches), user)
      }
      if (method !== 'POST') throw new ScimError(405, null, text.scim.method)
      const made = user(unwrap(directory.addPerson(input(await body(), null))))
      return json(201, made, { location: made.meta.location })
    }
    const before = directory.person(id)
    if (!before) throw refusals.not_found()
    switch (method) {
      case 'GET':
        return json(200, user(before))
      case 'PUT':
        return json(200, user(unwrap(directory.updatePerson(id, input(await body(), before)))))
      case 'PATCH': {
        const { externalId, userName, active, attributes } = before
        const { Operations } = parse(PatchSchema, await body())
        const allowed = ['externalId', 'userName', 'active', 'name', 'displayName', 'emails']
        const next = patched({ externalId, userName, active, ...attributes }, Operations, allowed)
        return json(200, user(unwrap(directory.updatePerson(id, input(next, before)))))
      }
      case 'DELETE':
        unwrap(directory.removePerson(id))
        return new Response(null, { status: 204 })
      default:
        throw new ScimError(405, null, text.scim.method)
    }
  }

  const groups = async (): Promise<Response> => {
    const input = (raw: unknown) => {
      const { externalId = null, displayName, members = [] } = parse(GroupSchema, raw)
      return { externalId, displayName, members: [...new Set(members.map((m) => m.value))] }
    }
    if (id === undefined) {
      if (method === 'GET') {
        const matches = filterOf<Group>(url.searchParams.get('filter'), {
          displayName: (g) => g.displayName,
          externalId: (g) => g.externalId,
          id: (g) => g.id,
        })
        return page(url, directory.groups().filter(matches), group)
      }
      if (method !== 'POST') throw new ScimError(405, null, text.scim.method)
      const made = group(unwrap(directory.addGroup(input(await body()))))
      return json(201, made, { location: made.meta.location })
    }
    const before = directory.group(id)
    if (!before) throw refusals.not_found()
    switch (method) {
      case 'GET':
        return json(200, group(before))
      case 'PUT':
        return json(200, group(unwrap(directory.updateGroup(id, input(await body())))))
      case 'PATCH': {
        const { Operations } = parse(PatchSchema, await body())
        const now = { displayName: before.displayName, members: before.members.map((value) => ({ value })) }
        const next = patched(now, Operations, ['displayName', 'members'])
        return json(200, group(unwrap(directory.updateGroup(id, input(next)))))
      }
      case 'DELETE':
        unwrap(directory.removeGroup(id))
        return new Response(null, { status: 204 })
      default:
        throw new ScimError(405, null, text.scim.method)
    }
  }

  try {
    if (rest.length === 0 && resource === 'Users') return await users()
    if (rest.length === 0 && resource === 'Groups') return await groups()
    if (id === undefined && resource === 'ServiceProviderConfig' && method === 'GET') {
      const no = { supported: false }
      return json(200, {
        schemas: [schemaOf.config],
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: maxPage },
        changePassword: no,
        sort: no,
        etag: no,
        authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer', description: 'SCIM token' }],
      })
    }
    throw refusals.not_found()
  } catch (e) {
    if (!(e instanceof ScimError)) throw e
    return json(e.status, errorBody(e.status, e.scimType, e.message))
  }
}
