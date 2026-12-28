import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { ActorSnapshot } from '../core/actor'
import {
  type AppBuild,
  type AppManifest,
  appsTable,
  type BuildIssue,
  isReady,
  type ReadyBuild,
  type UsedPackage,
} from '../core/apps'
import type { OwnCover } from '../core/covers'
import { type BuildId, idPrefix, type NodeId, newId } from '../core/ids'
import { failpoint } from '../store/failpoint'
import { buildsInPoints, liveBuildsIn } from '../store/point-builds'
import type { ProjectStore } from '../store/project-store'
import type { OutputFile } from './bundle'
import { buildLimits } from './limits'
import { mapFiles, pack, zipped } from './packing'

type BuildRow = {
  id: BuildId
  node_id: NodeId
  number: number | null
  input: string
  commit_sha: string
  message: string
  by: string
  at: string
  issues: string
  manifest: string | null
  files: string | null
  packages: string
  kept_at: string | null
  requested_at: string | null
  requested_note: string | null
  requested_by: string | null
}
/**
 * The `manifest` column: what aina.json declares, the program the build made of `server/`, and what it drew of
 * `cover.html`, if there are any.
 */
type Declared = AppManifest & { readonly server?: string; readonly ownCover?: OwnCover }
const declared = (column: string | null) => {
  if (column === null) return { manifest: null, server: null, ownCover: null }
  const { server = null, ownCover = null, ...manifest } = { sites: [], ...JSON.parse(column) } as Declared
  return { manifest, server, ownCover }
}

const toBuild = (r: BuildRow): AppBuild => ({
  id: r.id,
  nodeId: r.node_id,
  number: r.number,
  input: r.input,
  commit: r.commit_sha,
  message: r.message,
  by: JSON.parse(r.by) as ActorSnapshot,
  at: r.at,
  issues: JSON.parse(r.issues) as BuildIssue[],
  packages: JSON.parse(r.packages) as UsedPackage[],
  ...declared(r.manifest),
  kept: r.kept_at !== null,
  requested:
    r.requested_at === null
      ? null
      : {
          at: r.requested_at,
          note: r.requested_note ?? '',
          by: JSON.parse(r.requested_by ?? '{}') as ActorSnapshot,
        },
})

export type AppErrorEntry = {
  readonly buildId: BuildId
  readonly message: string
  readonly stack: string
  readonly path: string
  readonly count: number
  readonly lastAt: string
}
/** Different errors kept for one app; the ones seen longest ago go first. */
const maxErrors = 50
/** Beside `files/` and not in it: nothing here is ever served to a browser. The maps end up gzipped (packing.ts). */
const [mapFile, serverMapFile] = mapFiles
const serverFile = 'server.js'
const coverPicture = 'cover'

type Server = { readonly code: string; readonly source: string; readonly map: string }
type Files = {
  readonly files: readonly OutputFile[]
  readonly map: string
  readonly server: Server | null
  readonly ownCover: { readonly cover: OwnCover; readonly bytes: Uint8Array } | null
}
function writeFiles(store: ProjectStore, id: BuildId, done: Files): void {
  const dir = join(store.paths.appBuilds, id)
  for (const f of done.files) {
    const path = join(dir, 'files', f.path)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, Buffer.from(f.base64, 'base64'))
  }
  writeFileSync(join(dir, mapFile), done.map)
  if (done.ownCover) writeFileSync(join(dir, coverPicture), done.ownCover.bytes)
  if (!done.server) return
  writeFileSync(join(dir, serverFile), done.server.source)
  writeFileSync(join(dir, serverMapFile), done.server.map)
}

/**
 * The versions of an app that stay however old they are: what is live, in the trash as well; what was live just
 * before, which is what one press goes back to and what pages still open were made of; and what a restore point
 * has live. null: that is not known of every point, so nothing may go.
 */
function needed(store: ProjectStore, node: NodeId): ReadonlySet<string> | null {
  const inPoints = buildsInPoints(store)
  if (!inPoints) return null
  const last = store.log.get<{ before: number | null }>(
    `SELECT json_extract(c.detail, '$.before') AS before FROM change_rows r JOIN changes c ON c.id = r.change_id
     WHERE r.tbl = ? AND r.row_key = ? AND json_extract(c.detail, '$.change') = 'app_published'
     ORDER BY r.rev DESC LIMIT 1`,
    [appsTable.name, JSON.stringify([node])],
  )
  const before = last?.before == null ? null : builds.numbered(store, node, last.before)
  return new Set([...inPoints, ...liveBuildsIn(store.db), ...(before ? [before.id] : [])])
}

/** null: there is none, or it cannot be read, and then a place in the code stays as it was said. */
function readMap(store: ProjectStore, id: BuildId, name: string): string | null {
  const path = join(store.paths.appBuilds, id, name)
  try {
    if (existsSync(zipped(path))) return gunzipSync(readFileSync(zipped(path))).toString('utf8')
    return existsSync(path) ? readFileSync(path, 'utf8') : null
  } catch (error) {
    console.error(`apps: ${name} of ${id} cannot be read`, error)
    return null
  }
}

/** The versions that are packed already, for as long as their project is open. */
const packed = new WeakMap<ProjectStore, Set<BuildId>>()

type NewBuild = Pick<AppBuild, 'nodeId' | 'input' | 'commit' | 'message' | 'by'> & { readonly at: string }
type Finished =
  | (Files & {
      readonly manifest: AppManifest
      readonly packages: readonly UsedPackage[]
      readonly notices: readonly BuildIssue[]
    })
  | { readonly issues: readonly BuildIssue[] }

/** The builds of a project's apps: rows in log.db, which no rewind touches, and files in app-builds/. */
export const builds = {
  latest(store: ProjectStore, node: NodeId): AppBuild | null {
    const r = store.log.get<BuildRow>('SELECT * FROM app_builds WHERE node_id = ? ORDER BY at DESC, id DESC LIMIT 1', [
      node,
    ])
    return r ? toBuild(r) : null
  },
  find(store: ProjectStore, id: string): AppBuild | null {
    const r = store.log.get<BuildRow>('SELECT * FROM app_builds WHERE id = ?', [id])
    return r ? toBuild(r) : null
  },
  numbered(store: ProjectStore, node: NodeId, number: number): AppBuild | null {
    const r = store.log.get<BuildRow>('SELECT * FROM app_builds WHERE node_id = ? AND number = ?', [node, number])
    return r ? toBuild(r) : null
  },
  /** Every version that can be shown, newest first. */
  ready(store: ProjectStore, node: NodeId): ReadyBuild[] {
    return store.log
      .all<BuildRow>('SELECT * FROM app_builds WHERE node_id = ? AND number IS NOT NULL ORDER BY number DESC', [node])
      .map(toBuild)
      .filter(isReady)
  },

  /** Files first, then the row that makes them a version, so a crash leaves only a folder nothing names. */
  add(store: ProjectStore, b: NewBuild, done: Finished): AppBuild {
    const id = newId.build()
    const ok = 'files' in done
    if (ok) writeFiles(store, id, done)
    store.log.tx(() => {
      // One that only waits for another try gives way, or a night without npm would push out what was built.
      store.log.run(`DELETE FROM app_builds WHERE node_id = ? AND input = '' AND number IS NULL`, [b.nodeId])
      const last = store.log.get<{ n: number | null }>('SELECT max(number) AS n FROM app_builds WHERE node_id = ?', [
        b.nodeId,
      ])
      store.log.run(
        `INSERT INTO app_builds
           (id, node_id, number, input, commit_sha, message, by, at, issues, manifest, files, packages)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          b.nodeId,
          ok ? (last?.n ?? 0) + 1 : null,
          b.input,
          b.commit,
          b.message,
          JSON.stringify(b.by),
          b.at,
          JSON.stringify(ok ? done.notices : done.issues),
          ok
            ? JSON.stringify({
                ...done.manifest,
                ...(done.server && { server: done.server.code }),
                ...(done.ownCover && { ownCover: done.ownCover.cover }),
              } satisfies Declared)
            : null,
          ok ? JSON.stringify(done.files.map((f) => f.path)) : null,
          JSON.stringify(ok ? done.packages : []),
        ],
      )
    })
    builds.prune(store, b.nodeId)
    return builds.find(store, id) as AppBuild
  },

  /**
   * Old versions make room for newer ones (docs/decisions/73). Comes back with how many went. It works from what
   * is there now and never waits, so nothing goes live in the middle, and one that was stopped is finished by the
   * next. It throws nothing: whoever calls it has just done something else, which is done.
   */
  prune(store: ProjectStore, node: NodeId): number {
    try {
      const inUse = needed(store, node)
      if (!inUse) return 0
      const over = (order: string, keep: number) =>
        store.log
          .all<{ id: string }>(`SELECT id FROM app_builds WHERE node_id = ? AND ${order}`, [node])
          .filter(({ id }) => !inUse.has(id))
          .slice(keep)
      const old = [
        ...over('kept_at IS NOT NULL ORDER BY number DESC, id DESC', buildLimits.keepPublished),
        ...over('kept_at IS NULL ORDER BY at DESC, id DESC', buildLimits.keep),
      ]
      const going = old.slice(-buildLimits.goAtOnce)
      for (const { id } of going) {
        // The row first. The other way round, a stop in between would leave a version to choose that has no files.
        store.log.run('DELETE FROM app_builds WHERE id = ?', [id])
        failpoint('prune.row_gone')
        rmSync(join(store.paths.appBuilds, id), { recursive: true, force: true })
      }
      return going.length
    } catch (error) {
      console.error(`apps: old versions of ${node} are still there`, error)
      return 0
    }
  },
  /** Makes the files of an app's versions smaller. One at a time for each app. Like `prune` it throws nothing. */
  async pack(store: ProjectStore, node: NodeId): Promise<void> {
    try {
      const done = packed.get(store) ?? new Set()
      packed.set(store, done)
      const ids = builds.ready(store, node).map((b) => b.id)
      if (ids.every((id) => done.has(id))) return
      // The oldest first: its files are on the disk for good, those of a version just built perhaps not yet.
      await pack(ids.toReversed().map((id) => join(store.paths.appBuilds, id)))
      for (const id of ids) done.add(id)
    } catch (error) {
      console.error(`apps: the versions of ${node} take more room than they have to`, error)
    }
  },
  /** The apps that have builds, also those that are in no tree any more. */
  nodes(store: ProjectStore): NodeId[] {
    return store.log.all<{ node_id: NodeId }>('SELECT DISTINCT node_id FROM app_builds').map((r) => r.node_id)
  },
  /**
   * Folders that no row names: a stop came between the two of `add` or of `prune`. Neither ever waits in between,
   * so what is found here is never under way.
   */
  sweep(store: ProjectStore): void {
    const dir = store.paths.appBuilds
    if (!existsSync(dir)) return
    const known = new Set(store.log.all<{ id: string }>('SELECT id FROM app_builds').map((r) => r.id))
    for (const name of readdirSync(dir)) {
      if (name.startsWith(idPrefix.build) && !known.has(name)) rmSync(join(dir, name), { recursive: true, force: true })
    }
  },

  /** The same version again, from source that changed only where this app does not look. */
  sameAs(store: ProjectStore, id: BuildId, input: string): void {
    store.log.run('UPDATE app_builds SET input = ? WHERE id = ?', [input, id])
  },

  /** Before a version goes live: from now on it counts as one that was. */
  keep(store: ProjectStore, id: BuildId, at: string): void {
    store.log.run('UPDATE app_builds SET kept_at = ? WHERE id = ? AND kept_at IS NULL', [at, id])
  },
  request(store: ProjectStore, id: BuildId, r: { at: string; note: string; by: ActorSnapshot }): void {
    store.log.run('UPDATE app_builds SET requested_at = ?, requested_note = ?, requested_by = ? WHERE id = ?', [
      r.at,
      r.note,
      JSON.stringify(r.by),
      id,
    ])
  },
  /** Takes back what was asked of this version and of every one before it, or an older request would show instead. */
  dropRequests(store: ProjectStore, node: NodeId, upTo: number): void {
    store.log.run(
      `UPDATE app_builds SET requested_at = NULL, requested_note = NULL, requested_by = NULL
       WHERE node_id = ? AND number <= ?`,
      [node, upTo],
    )
  },

  /** Where a built file is, or null when the build has no such file: only names the build recorded are looked at. */
  file(store: ProjectStore, id: BuildId, path: string): string | null {
    const files = builds.fileNames(store, id)
    return files.includes(path) ? join(store.paths.appBuilds, id, 'files', path) : null
  },
  fileNames(store: ProjectStore, id: BuildId): string[] {
    const r = store.log.get<{ files: string | null }>('SELECT files FROM app_builds WHERE id = ?', [id])
    return r?.files ? (JSON.parse(r.files) as string[]) : []
  },
  map(store: ProjectStore, id: BuildId): string | null {
    return readMap(store, id, mapFile)
  },

  /** Where the picture of `ownCover` is. */
  coverPath: (store: ProjectStore, id: BuildId): string => join(store.paths.appBuilds, id, coverPicture),

  /** The bundled program of a version that has one. */
  server(store: ProjectStore, id: BuildId): Uint8Array {
    return readFileSync(join(store.paths.appBuilds, id, serverFile))
  },
  serverMap(store: ProjectStore, id: BuildId): string | null {
    return readMap(store, id, serverMapFile)
  },

  errors(store: ProjectStore, node: NodeId): AppErrorEntry[] {
    return store.log
      .all<{ build_id: BuildId; message: string; stack: string; path: string; count: number; last_at: string }>(
        'SELECT * FROM app_errors WHERE node_id = ? ORDER BY last_at DESC LIMIT 20',
        [node],
      )
      .map((r) => ({
        buildId: r.build_id,
        message: r.message,
        stack: r.stack,
        path: r.path,
        count: r.count,
        lastAt: r.last_at,
      }))
  },
  addError(store: ProjectStore, node: NodeId, e: Omit<AppErrorEntry, 'count' | 'lastAt'>, at: string): void {
    const hash = createHash('sha256').update([e.buildId, e.message, e.stack].join('\0')).digest('hex')
    store.log.tx(() => {
      store.log.run(
        `INSERT INTO app_errors (node_id, hash, build_id, message, stack, path, count, first_at, last_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT (node_id, hash) DO UPDATE SET count = count + 1, last_at = excluded.last_at, path = excluded.path`,
        [node, hash, e.buildId, e.message, e.stack, e.path, at, at],
      )
      store.log.run(
        `DELETE FROM app_errors WHERE node_id = ? AND hash NOT IN
           (SELECT hash FROM app_errors WHERE node_id = ? ORDER BY last_at DESC, hash LIMIT ?)`,
        [node, node, maxErrors],
      )
    })
  },
}
