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

/** One of an app's addresses, under /app/<label>/ on Aina's own. */
export type AppPlace = {
  readonly label: string
  readonly at: { readonly kind: 'live' } | { readonly kind: 'preview'; readonly number: number }
}

/** Where every app is. Nothing of Aina's own is under it, and Aina's own pages are never served from it. */
export const appsPath = '/app/'
/** The platform's own files for the pages of every app. No app's name starts with `_`. */
export const platformPath = `${appsPath}_aina/`
/** Ends in a slash. */
export function pathOf(place: AppPlace): string {
  const own = `${appsPath}${place.label}/`
  return place.at.kind === 'live' ? own : `${own}preview/${place.at.number}/`
}

/** A path under /app/ → which app's address it is and what of the app is asked for. null: no app could have it. */
export function placeAt(path: string): { place: AppPlace; rest: string | null } | null {
  const [, label, rest] = path.match(/^\/app\/([a-z0-9][a-z0-9-]{0,62})(\/.*)?$/) ?? []
  if (label === undefined) return null
  const [, number, inPreview] = rest?.match(/^\/preview\/([1-9]\d{0,8})(\/.*)?$/) ?? []
  return number === undefined
    ? { place: { label, at: { kind: 'live' } }, rest: rest?.slice(1) ?? null }
    : { place: { label, at: { kind: 'preview', number: Number(number) } }, rest: inPreview?.slice(1) ?? null }
}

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
  /** How its files expect to be served (apps/bundle.ts). An older one is built again before it opens. */
  readonly format: number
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
