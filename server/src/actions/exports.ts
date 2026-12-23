/**
 * Files made from a node, kept only long enough to be fetched. Each is downloaded through an address
 * this server signs, which opens it only while the login or token that asked for it can still read the
 * node. Nothing here is content: losing the folder loses nothing.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type Grantee, granteeOf, principalOf, type Session } from '../core/actor'
import { fail } from '../core/errors'
import { type NodeId, newId, type ProjectId } from '../core/ids'
import { NodeIdSchema, ProjectIdSchema, z } from '../core/schema'
import type { Continuing } from '../core/streams'
import { text } from '../core/text'
import { isPast } from '../core/time'
import type { Gate, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { DataPaths } from '../store/paths'
import { filePolicy, type ServedFile } from './files'

export const exportPolicy = {
  /** Kept of one person's finished files per project; asking for another drops the oldest. */
  perPerson: 20,
} as const

export type ExportDeps = {
  readonly aina: AinaDb
  readonly gate: Gate
  readonly paths: DataPaths
  readonly siteUrl: () => string
  readonly now: () => Date
  readonly reserveBytes: number
  readonly freeBytes: (dir: string) => number
  readonly resume: (grantee: Grantee) => Session | null
}

export type Scratch = { readonly input: string; readonly output: string }
export type Download = Omit<ServedFile, 'fileId' | 'version'>

const payloadSchema = z.object({
  p: ProjectIdSchema,
  n: NodeIdSchema,
  id: z.string(),
  o: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
  h: z.string(),
  g: z.custom<Grantee>((g) => typeof g === 'object' && g !== null),
  e: z.number(),
})

const base64url = (s: string) => Buffer.from(s).toString('base64url')

export function createExports(deps: ExportDeps) {
  const { aina, gate, now } = deps
  const folder = (id: ProjectId) => deps.paths.project(id).exports
  /** Named by the person it belongs to, so their oldest can be told from others'. */
  const stored = (projectId: ProjectId, owner: string, id: string) => join(folder(projectId), `${owner}.${id}`)

  const signature = (body: string) =>
    createHmac(
      'sha256',
      aina.serverKey('export_links', () => randomBytes(32).toString('hex')),
    )
      .update(body)
      .digest('base64url')

  /** Ids are ULIDs, so names sort by the time they were made. */
  function makeRoom(projectId: ProjectId, owner: string): void {
    const mine = readdirSync(folder(projectId))
      .filter((n) => n.startsWith(`${owner}.`))
      .sort()
    for (const n of mine.slice(0, Math.max(0, mine.length - exportPolicy.perPerson + 1))) {
      rmSync(join(folder(projectId), n), { force: true })
    }
  }

  const project = {
    get siteUrl() {
      return deps.siteUrl()
    },

    /** A folder to build in, removed when `work` ends however it ends. */
    async scratch<T>(h: Handle, work: (at: Scratch) => Promise<T>): Promise<T> {
      if (deps.freeBytes(deps.paths.project(h.project.id).dir) < deps.reserveBytes) {
        fail.notAllowed(text.files.rules.diskFull)
      }
      const dir = join(folder(h.project.id), `tmp-${newId.upload()}`)
      mkdirSync(dir, { recursive: true })
      try {
        return await work({ input: join(dir, 'input'), output: join(dir, 'output') })
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },

    /** Keeps a finished file and hands out the address it can be fetched at for a while. */
    async publish(h: Handle, nodeId: NodeId, built: string, { name, mime }: { name: string; mime: string }) {
      const hash = createHash('sha256')
      for await (const chunk of Bun.file(built).stream()) hash.update(chunk)
      const sha256 = hash.digest('hex')
      const size = statSync(built).size
      const grantee = granteeOf(h.session) ?? fail.notFound()
      const owner = principalOf(h.session.actor)
      const id = newId.upload()
      makeRoom(h.project.id, owner)
      renameSync(built, stored(h.project.id, owner, id))
      const e = now().getTime() + filePolicy.linkMs
      const body = base64url(
        JSON.stringify({ p: h.project.id, n: nodeId, id, o: owner, name, mime, size, h: sha256, g: grantee, e }),
      )
      const url = `${deps.siteUrl()}/api/exports/get/${body}.${signature(body)}`
      return { url, expiresAt: new Date(e).toISOString(), name, mime, size, sha256 }
    },
  }

  const web = {
    /** A signed address → the file, if whoever asked for it can still see the node it was made from. */
    serveLink(token: string): (Download & Continuing) | null {
      const [body = '', mac = '', extra] = token.split('.')
      const [given, expected] = [Buffer.from(mac), Buffer.from(signature(body))]
      if (extra !== undefined || given.length !== expected.length || !timingSafeEqual(given, expected)) return null
      const payload = payloadSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString()))
      if (!payload.success || isPast(payload.data.e, now().getTime())) return null
      const { p, n, id, o, name, mime, size, h, g } = payload.data
      const still = () => {
        const session = deps.resume(g)
        const handle = session && gate.open(session, p, { mode: 'read', role: 'view' })
        return handle?.ok === true && !!handle.value.view().findNode(n)
      }
      const path = stored(p, o, id)
      return still() && existsSync(path) ? { name, mime, size, sha256: h, path, still } : null
    },
  }

  return {
    project,
    web,
    /** Removes files whose addresses have expired, and what a crash left half built. */
    async sweep(): Promise<void> {
      const oldest = now().getTime() - filePolicy.linkMs
      for (const p of aina.projectSummaries()) {
        const dir = folder(p.id)
        if (!existsSync(dir)) continue
        for (const name of readdirSync(dir)) {
          const path = join(dir, name)
          if (statSync(path).mtimeMs < oldest) rmSync(path, { recursive: true, force: true })
        }
      }
    },
  }
}

export type Exports = ReturnType<typeof createExports>
