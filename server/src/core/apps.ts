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

/**
 * Who may open the live version of an app: its project's owner and developers, every member, or anyone
 * who has the link. Only the owner in person changes it, and every app starts at the first.
 */
export const accessLevels = ['private', 'members', 'link'] as const
export type AccessLevel = (typeof accessLevels)[number]
export type AppAccess =
  | { readonly level: 'private' | 'members' }
  | {
      readonly level: 'link'
      readonly link: string
      /** A later version that declares more shows visitors no more. */
      readonly agreed: Agreed
      /** What it goes back to when the link is closed: what it was before. */
      readonly closesTo: ClosedLevel
    }
export type ClosedLevel = Exclude<AccessLevel, 'link'>

/** Something of the project a version reads, as its owner is shown it before letting visitors in. */
export type Exposed =
  | { readonly kind: 'database' | 'doc' | 'sheet'; readonly id: NodeId; readonly name: string }
  | { readonly kind: 'file'; readonly id: 'all'; readonly name: string }

/** What the owner let visitors read. Made from the list they were shown and never from a manifest, which may name more. */
export type Agreed = { readonly nodes: readonly NodeId[]; readonly library: boolean }
export const agreedTo = (shown: readonly Exposed[]): Agreed => ({
  nodes: shown.flatMap((x) => (x.kind === 'file' ? [] : [x.id])),
  library: shown.some((x) => x.kind === 'file'),
})
export const covers = (agreed: Agreed, item: Exposed): boolean =>
  item.kind === 'file' ? agreed.library : agreed.nodes.includes(item.id)

/**
 * All a visitor may reach. It is not an AppScope, so whatever an app gets more of later, such as a folder
 * of files of its own, does not reach visitors along with it: gate/ stops compiling until someone decides.
 */
export type VisitorScope = {
  readonly project: ProjectId
  readonly nodes: ReadonlyMap<string, 'read'>
  readonly files: boolean
  readonly preview: true
}
/** What a visitor with the link may read of a version: what it declares and the owner agreed to. Never a write. */
export function visitorScope(project: ProjectId, manifest: AppManifest, agreed: Agreed): VisitorScope {
  const declared = new Set([...manifest.read, ...manifest.write])
  const nodes = new Map(agreed.nodes.filter((id) => declared.has(id)).map((id) => [id, 'read'] as const))
  return { project, nodes, files: manifest.files && agreed.library, preview: true }
}

/** One of an app's addresses, under /app/<label>/ on Aina's own. */
export type AppPlace = {
  readonly label: string
  readonly at:
    | { readonly kind: 'live' }
    | { readonly kind: 'preview'; readonly number: number }
    /** The live version for whoever has the link, logged in or not. */
    | { readonly kind: 'link'; readonly link: string }
    /** Straight from the server someone runs in the project's terminal while they write the app. */
    | { readonly kind: 'dev' }
}

/** Where every app is. Nothing of Aina's own is under it, and Aina's own pages are never served from it. */
export const appsPath = '/app/'
/** The platform's own files for the pages of every app. No app's name starts with `_`. */
export const platformPath = `${appsPath}_aina/`
/** Ends in a slash. */
export function pathOf(place: AppPlace): string {
  const own = `${appsPath}${place.label}/`
  switch (place.at.kind) {
    case 'live':
      return own
    case 'preview':
      return `${own}preview/${place.at.number}/`
    case 'link':
      return `${own}link/${place.at.link}/`
    case 'dev':
      return `${own}dev/`
  }
}

/** A path under /app/ → which app's address it is and what of the app is asked for. null: no app could have it. */
export function placeAt(path: string): { place: AppPlace; rest: string | null } | null {
  const [, label, rest] = path.match(/^\/app\/([a-z0-9][a-z0-9-]{0,62})(\/.*)?$/) ?? []
  if (label === undefined) return null
  const [, number, inPreview] = rest?.match(/^\/preview\/([1-9]\d{0,8})(\/.*)?$/) ?? []
  if (number !== undefined) {
    return { place: { label, at: { kind: 'preview', number: Number(number) } }, rest: inPreview?.slice(1) ?? null }
  }
  const [, link, inLink] = rest?.match(/^\/link\/([\w-]{32})(\/.*)?$/) ?? []
  if (link !== undefined) return { place: { label, at: { kind: 'link', link } }, rest: inLink?.slice(1) ?? null }
  const [inDev, underDev] = rest?.match(/^\/dev(\/.*)?$/) ?? []
  if (inDev !== undefined) return { place: { label, at: { kind: 'dev' } }, rest: underDev?.slice(1) ?? null }
  return { place: { label, at: { kind: 'live' } }, rest: rest?.slice(1) ?? null }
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

/** An npm package that is part of a build, and how much of the built files came from it. */
export type UsedPackage = { readonly name: string; readonly version: string; readonly bytes: number }

export type AppBuild = {
  readonly id: BuildId
  readonly nodeId: NodeId
  readonly number: number | null
  readonly input: string
  readonly commit: string
  readonly message: string
  readonly by: ActorSnapshot
  readonly at: string
  /** Why it failed; of one that worked, what in it will not work when it runs. */
  readonly issues: readonly BuildIssue[]
  readonly packages: readonly UsedPackage[]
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
