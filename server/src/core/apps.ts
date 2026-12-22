import type { ActorSnapshot } from './actor'
import type { BuildId, NodeId, ProjectId } from './ids'
import { z } from './schema'
import { defineTable, type RowOf, type RowRule } from './table'
import { text } from './text'

/** What one app may touch. Declared in its aina.json, so it is part of a build and changes only with one. */
export type AppManifest = {
  readonly read: readonly NodeId[]
  /** Databases it may add, change and delete rows of. Reading them is included. */
  readonly write: readonly NodeId[]
  /** Whether it may list and open the project's file library. */
  readonly files: boolean
}

/**
 * The limit a person's session carries while they use an app: that project, the nodes the app declared,
 * and never more than the role `use`. gate/ applies it on every open, on top of the person's own role.
 */
export type AppScope = {
  readonly project: ProjectId
  readonly nodes: ReadonlyMap<string, 'read' | 'write'>
  readonly files: boolean
  /** A build nobody has published yet only reads: there is no copy of the data for it to try things on. */
  readonly preview: boolean
}

export function scopeOf(project: ProjectId, manifest: AppManifest, preview: boolean): AppScope {
  const nodes = new Map<string, 'read' | 'write'>(manifest.read.map((id) => [id, 'read']))
  for (const id of manifest.write) nodes.set(id, 'write')
  return { project, nodes, files: manifest.files, preview }
}

/** An address an app is opened at: the live version's, or the one for previews. */
export type AppPlace = { readonly label: string; readonly preview: boolean }

/** Something a build could not accept, said so that whoever wrote the code can fix it. */
export type BuildIssue = {
  /** Path in the repo; null when it is not about one file. */
  readonly file: string | null
  /** Both count from 1. */
  readonly line: number | null
  readonly column: number | null
  readonly message: string
  /** The line of source it points at. */
  readonly source: string | null
}

export type AppBuild = {
  readonly id: BuildId
  readonly nodeId: NodeId
  readonly number: number | null
  readonly input: string
  readonly commit: string
  readonly message: string
  readonly by: ActorSnapshot
  readonly at: string
  readonly issues: readonly BuildIssue[]
  readonly manifest: AppManifest | null
  /** It has been live, or was about to be: it is never cleaned up. */
  readonly kept: boolean
  readonly requested: { readonly at: string; readonly note: string; readonly by: ActorSnapshot } | null
}
/** A build that can be shown: it has files, a number and a manifest. */
export type ReadyBuild = AppBuild & { readonly number: number; readonly manifest: AppManifest }

export const isReady = (b: AppBuild): b is ReadyBuild => b.number !== null && b.manifest !== null

const appColumns = { node_id: z.string(), dir: z.string(), live: z.string().nullable() }
type AppContent = RowOf<typeof appColumns>

/**
 * Which build is live changes only by publishing, which is for people. An undo may take back anything,
 * and agents may undo, so it must not reach this: one could put back a version its person took down.
 */
const liveOnlyByPublishing: RowRule<AppContent> = ({ before, after, undoes }) =>
  undoes !== null && after !== null && after.live !== (before?.live ?? null) ? text.apps.rules.liveNotUndoable : null

/** The app nodes: a platform table like the tree, because gate, apps and snapshots all need it. */
export const appsTable = defineTable({
  name: '_aina_apps',
  key: ['node_id'],
  columns: appColumns,
  node: (row) => row.node_id as NodeId,
  rules: [liveOnlyByPublishing],
})

const repoColumns = { branch: z.string(), head: z.string() }

/** Git history only grows: taking back a push is another commit, made in the repo. */
const pushedStays: RowRule<RowOf<typeof repoColumns>> = ({ undoes }) =>
  undoes === null ? null : text.apps.rules.pushNotUndoable

export const appRepoTable = defineTable({
  name: '_aina_app_repo',
  key: ['branch'],
  columns: repoColumns,
  node: () => null,
  rules: [pushedStays],
})
export const mainBranch = 'main'
