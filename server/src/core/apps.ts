import type { ActorSnapshot, Session, Stop } from './actor'
import type { Connections } from './connections'
import type { CoverWish, OwnCover } from './covers'
import type { BuildId, NodeId, ProjectId } from './ids'
import type { LookWish } from './looks'
import type { MapArea } from './maps'
import { z } from './schema'
import { defineTable, type RowOf, type RowRule } from './table'
import { text } from './text'

/** What one app may touch. Declared in its aina.json, so it is part of a build and changes only with one. */
export type AppManifest = {
  readonly read: readonly NodeId[]
  /** Databases and sheets it may change the rows and cells of. Reading them is included. */
  readonly write: readonly NodeId[]
  /** Whether it may list and open all of the project's file library, and not only its own folder. */
  readonly files: boolean
  /** Hosts outside Aina its pages ask to reach over https. Asking is not getting (docs/decisions/54). */
  readonly sites: readonly string[]
  /** The services its server side may have aina call (core/connections.ts). Left out: none. */
  readonly connect?: Connections
  /** The pieces of the world its pages ask for by name (docs/decisions/79). Left out: none. */
  readonly maps?: Readonly<Record<string, MapArea>>
  /** What its cover says and which colour it has (docs/decisions/81). Left out: Aina decides. */
  readonly cover?: CoverWish
  /** How its pages look (docs/decisions/83). Left out only by versions built before it had to be said. */
  readonly look?: LookWish
}

/** Where an app may reach is decided by address: `http(s)://host[:port]`, for a site as for a service. */
export const siteAddress = (site: string): string => `https://${site}`
export const addressesOf = (m: Pick<AppManifest, 'sites' | 'connect'>): string[] => [
  ...new Set([...m.sites.map(siteAddress), ...Object.values(m.connect ?? {}).map((c) => c.url)]),
]

/** How many of those one version may name. Each is repeated in the headers of every page. */
export const maxSites = 10

declare const checked: unique symbol
/** The name of a host outside Aina that an app may reach over https. Only `outsideHost` makes one. */
export type OutsideHost = string & { readonly [checked]: true }
/**
 * A plain, lower case DNS name with a dot in it, whose last label starts with a letter: so no scheme, port,
 * path, wildcard or IP address, and nothing that a header could read as anything but a host.
 */
const hostName = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
const isOutsideHost = (raw: string): raw is OutsideHost => hostName.test(raw) && !raw.endsWith('.localhost')
/**
 * null: not a name an app may be let out to, so nothing of it may end up in a header. `own`: the host names
 * Aina is at. `*.localhost` is whoever's computer the browser runs on, which may be where Aina is.
 */
export const outsideHost = (raw: string, own: readonly string[]): OutsideHost | null =>
  isOutsideHost(raw) && !own.includes(raw) ? raw : null

/**
 * Whose page a request to an app's server came from (auth/apps.ts). Unlike a visit to a page, it says so
 * also once another version is live, so the page can be told that it is the old one, and what is under way
 * can be finished.
 */
export type ServerCaller = {
  /** The version the page was made of. */
  readonly build: BuildId
  /** Which login, or which tab of an agent's: what ends for one of them goes on for the others. */
  readonly from: string
  /**
   * Their Session as it stands now, narrowed to what `resolve` finds for them. null: they may no longer.
   * Asked each time, so what was taken back is gone for the very next call. `broken`: what else than their
   * login or tab may stop that session.
   */
  enter<A extends { readonly nodeId: NodeId; readonly scope: AppScope }>(
    resolve: (session: Session) => A | null,
    broken?: () => Stop | null,
  ): { readonly session: Session; readonly app: A } | null
}

/** The app itself. `title` names its folder in the file library; null when agents may not know it. */
export type AppPage = { readonly id: NodeId; readonly title: string | null }

/**
 * The limit a person's session carries while they use an app: that project, the nodes the app declared,
 * its own folder in the file library, and never more than the role `use`. gate/ applies it on every open,
 * on top of the person's own role.
 */
export type AppScope = {
  readonly project: ProjectId
  readonly page: AppPage
  readonly nodes: ReadonlyMap<string, 'read' | 'write'>
  readonly files: boolean
  /** A build nobody has published yet only reads: there is no copy of the data for it to try things on. */
  readonly preview: boolean
  readonly visitor?: never
}

export function scopeOf(project: ProjectId, page: AppPage, manifest: AppManifest, preview: boolean): AppScope {
  const nodes = new Map<string, 'read' | 'write'>(manifest.read.map((id) => [id, 'read']))
  for (const id of manifest.write) nodes.set(id, 'write')
  return { project, page, nodes, files: manifest.files, preview }
}

/** The file library's tables by name, for gate/, which holds an app to its folder and may not import kinds/. */
export const libraryTables = { files: '_aina_files', appFolders: '_aina_app_folders' } as const

/** An app's own folder in the file library, as things stand now. */
export type AppFolder = {
  /** null until it first keeps a file, and while the app is in the trash. */
  readonly path: string | null
  /** Whether a folder is this one or in it. One that another app has of its own in there is not. */
  holds(folder: string): boolean
  /** Whether anything in the library is under this name at the top, for naming a new one. */
  taken(name: string): boolean
}

/** Where an app is told its own file is: from its folder on, whatever is above that. Others are told the whole of it. */
export function placeIn(own: Pick<AppFolder, 'path' | 'holds'> | null, folder: string): string {
  if (!own?.path || !own.holds(folder)) return folder
  return folder === own.path ? '' : folder.slice(own.path.length + 1)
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
  /** The files the app keeps in its own folder of the library. */
  | { readonly kind: 'own'; readonly id: 'own'; readonly name: string }

/** What the owner let visitors read. Made from the list they were shown and never from a manifest, which may name more. */
export type Agreed = {
  readonly nodes: readonly NodeId[]
  readonly library: boolean
  readonly own: boolean
  /** Outside sites the owner ticked for visitors. None unless they did. */
  readonly sites?: readonly string[]
  /** Every outside site they could tick then, so that what they left alone is not asked about again. */
  readonly sitesShown?: readonly string[]
}
export const agreedTo = (shown: readonly Exposed[]): Agreed => ({
  nodes: shown.flatMap((x) => (x.kind === 'file' || x.kind === 'own' ? [] : [x.id])),
  library: shown.some((x) => x.kind === 'file'),
  own: shown.some((x) => x.kind === 'own'),
})
export function covers(agreed: Agreed, item: Exposed): boolean {
  switch (item.kind) {
    case 'file':
      return agreed.library
    case 'own':
      return agreed.own
    default:
      return agreed.nodes.includes(item.id)
  }
}

/**
 * All a visitor may reach. It is not an AppScope, so whatever an app gets more of later does not reach
 * visitors along with it: gate/ stops compiling until someone decides.
 */
export type VisitorScope = {
  readonly project: ProjectId
  /**
   * Whose own folder of files they may read. While it is null they are not told that there is one. Never with
   * a title: that names the folder an app begins, and visitors begin none.
   */
  readonly page: { readonly id: NodeId; readonly title: null } | null
  readonly nodes: ReadonlyMap<string, 'read'>
  readonly files: boolean
  readonly preview: true
  /** A visitor is not shown the documents of rows (decision 81). */
  readonly visitor: true
}
/** What a visitor with the link may read of a version: what it declares and the owner agreed to. Never a write. */
export function visitorScope(project: ProjectId, app: NodeId, manifest: AppManifest, agreed: Agreed): VisitorScope {
  const declared = new Set([...manifest.read, ...manifest.write])
  const nodes = new Map(agreed.nodes.filter((id) => declared.has(id)).map((id) => [id, 'read'] as const))
  const page = agreed.own ? { id: app, title: null } : null
  return { project, page, nodes, files: manifest.files && agreed.library, preview: true, visitor: true }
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
  /** Set where people are told something in their own words instead. `no_look`: aina.json has no `look`. `offline`: npm could not be reached. */
  readonly code?: 'no_look' | 'offline'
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
  /** The hash of the program `server/index.ts` was bundled into. null: this version has no server side. */
  readonly server: string | null
  /** The cover it brought itself, if that could be drawn. */
  readonly ownCover: OwnCover | null
  /** It has been live, or was about to be. Such versions are kept longer (docs/decisions/73). */
  readonly kept: boolean
  readonly requested: { readonly at: string; readonly note: string; readonly by: ActorSnapshot } | null
}
/** A build that can be shown: it has files, a number and a manifest. */
export type ReadyBuild = AppBuild & { readonly number: number; readonly manifest: AppManifest }

export const isReady = (b: AppBuild): b is ReadyBuild => b.number !== null && b.manifest !== null

const appColumns = { node_id: z.string(), dir: z.string(), live: z.string().nullable() }
type AppContent = RowOf<typeof appColumns>

/**
 * Which build is live changes only by publishing. An undo may take back anything, and agents may undo, so it
 * must not reach this: one could put back a version its person took down.
 */
const liveOnlyByPublishing: RowRule<AppContent> = ({ before, after, undoes }) =>
  undoes !== null && after !== null && after.live !== (before?.live ?? null) ? text.apps.rules.liveNotUndoable : null

/** The app nodes: a platform table like the tree, because gate, apps and snapshots all need it. */
export const appsTable = defineTable({
  name: '_aina_apps',
  key: ['node_id'],
  columns: appColumns,
  node: (row) => row.node_id as NodeId,
  shown: 'asStored',
  throughLink: () => null,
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
  node: null,
  rules: [pushedStays],
})
export const mainBranch = 'main'
