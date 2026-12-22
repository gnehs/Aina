import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ActorSnapshot } from '../core/actor'
import {
  type AppBuild,
  type AppManifest,
  type BuildIssue,
  isReady,
  type ReadyBuild,
  type UsedPackage,
} from '../core/apps'
import { type BuildId, type NodeId, newId } from '../core/ids'
import type { ProjectStore } from '../store/project-store'
import { buildFormat, type OutputFile } from './bundle'
import { buildLimits } from './limits'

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
  format: number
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
  manifest: r.manifest === null ? null : (JSON.parse(r.manifest) as AppManifest),
  kept: r.kept_at !== null,
  format: r.format,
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
const mapFile = 'map.json'

type Files = { readonly files: readonly OutputFile[]; readonly map: string }
function writeFiles(store: ProjectStore, id: BuildId, done: Files): void {
  const dir = join(store.paths.appBuilds, id)
  for (const f of done.files) {
    const path = join(dir, 'files', f.path)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, Buffer.from(f.base64, 'base64'))
  }
  writeFileSync(join(dir, mapFile), done.map)
}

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
           (id, node_id, number, input, commit_sha, message, by, at, issues, manifest, files, format, packages)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          ok ? JSON.stringify(done.manifest) : null,
          ok ? JSON.stringify(done.files.map((f) => f.path)) : null,
          buildFormat,
          JSON.stringify(ok ? done.packages : []),
        ],
      )
    })
    builds.prune(store, b.nodeId)
    return builds.find(store, id) as AppBuild
  },

  /** The same version, built again. The old files go once the row names the new ones, so a crash leaves it openable. */
  replaceFiles(store: ProjectStore, id: BuildId, done: Files): void {
    const old = builds.fileNames(store, id)
    const names = done.files.map((f) => f.path)
    writeFiles(store, id, done)
    store.log.run('UPDATE app_builds SET files = ?, format = ? WHERE id = ?', [JSON.stringify(names), buildFormat, id])
    for (const f of old) {
      if (!names.includes(f)) rmSync(join(store.paths.appBuilds, id, 'files', f), { force: true })
    }
  },

  /** Versions that were never published make room for newer ones. Published ones, and what a restore point may name, stay. */
  prune(store: ProjectStore, node: NodeId): void {
    const old = store.log.all<{ id: string }>(
      `SELECT id FROM app_builds WHERE node_id = ? AND kept_at IS NULL ORDER BY at DESC, id DESC LIMIT -1 OFFSET ?`,
      [node, buildLimits.keep],
    )
    for (const { id } of old) {
      store.log.run('DELETE FROM app_builds WHERE id = ?', [id])
      rmSync(join(store.paths.appBuilds, id), { recursive: true, force: true })
    }
  },

  /** The same version again, from source that changed only where this app does not look. */
  sameAs(store: ProjectStore, id: BuildId, input: string): void {
    store.log.run('UPDATE app_builds SET input = ? WHERE id = ?', [input, id])
  },

  /** Before a version goes live: from now on it is never cleaned up. */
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
    const path = join(store.paths.appBuilds, id, mapFile)
    return existsSync(path) ? readFileSync(path, 'utf8') : null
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
