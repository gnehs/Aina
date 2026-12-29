import { createHash } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { SourceMap } from 'node:module'
import { join, posix } from 'node:path'
import { commit, type WriteMeta } from '../changes/committer'
import { type AtLeast, atLeast, memberOpens } from '../core/access'
import { type ActorSnapshot, actorShortName, principalOf, type Session } from '../core/actor'
import { type AppPlace, pathOf } from '../core/app-places'
import {
  type AppBuild,
  type AppManifest,
  addressesOf,
  appRepoTable,
  appsTable,
  type BuildIssue,
  covers,
  type Exposed,
  isReady,
  mainBranch,
  type OutsideHost,
  outsideHost,
  type ReadyBuild,
  scopeOf,
  siteAddress,
  visitorScope,
} from '../core/apps'
import type { AppStanding } from '../core/automation'
import type { PicturedActor } from '../core/avatar'
import { colorsOf, coverFile, coverPictures, type OwnCover } from '../core/covers'
import { type DrawProblem, drawingLimits } from '../core/drawing'
import { Abort, fail, RuleViolation } from '../core/errors'
import { type AgentId, type BuildId, type NodeId, newId, type ProjectId, type UserId } from '../core/ids'
import { appsRun } from '../core/lifecycle'
import { publishLink } from '../core/links'
import type { Look } from '../core/looks'
import { requestIn } from '../core/notices'
import { Picture } from '../core/picture'
import type { Tell } from '../core/push'
import { whileAllowed } from '../core/streams'
import { text } from '../core/text'
import { type Gate, type Handle, type LinkHandle, storeOf, type WriteHandle } from '../gate/gate'
import type { ReadView } from '../gate/view'
import type { AinaDb } from '../store/aina-db'
import type { DataPaths } from '../store/paths'
import type { ProjectStore } from '../store/project-store'
import type { Db } from '../store/sqlite'
import { type AppFacts, askedOf, createAttention } from './attention'
import { build, planOf } from './build'
import { builds } from './builds'
import { isTextSource, type SourceFile } from './bundle'
import { type CoverOf, createCovers, lookOf } from './covers'
import { createDevPrograms, type DevSource } from './dev-program'
import type { Drawing } from './drawing/draw'
import { endGit, gitStream, type Repo, repoAt } from './git'
import { askedIn, createGoingLive, type GoingLiveDeps, type Outcome, type Source } from './going-live'
import { pushLimits } from './limits'
import { readManifest } from './manifest'
import { bundledFolder } from './packages/bundled'
import { lockfileName, type Plan } from './packages/lockfile'
import { createMirror } from './packages/mirror'
import { askingFor, npmAt } from './packages/npm'
import { createPackageStore } from './packages/store'
import { pkt } from './pktline'
import { isNewer, othersBackFrom, upgradeOf, writesSince } from './published'
import { inspect } from './receive'
import { type AppRun, addLeftOut, addRun, isLeftOut, type LeftOut, listRuns, runLimits } from './runs'
import { isUntouched, type RepoFile, templateFor } from './template'

const t = text.apps
type AppRow = { readonly node_id: string; readonly dir: string; readonly live: string | null }
type Developer = WriteHandle<AtLeast<'develop'>>
/** What of an app would run now with nobody there, or why nothing does. */
export type Unattended =
  | { readonly ok: true; readonly place: AppPlace; readonly build: BuildId }
  | { readonly ok: false; readonly why: AppStanding }

export type AppDeps = {
  /** Has the maps a new version declares on their way (actions/map-cache.ts). */
  maps: (project: ProjectId, maps: NonNullable<AppManifest['maps']>) => void
  /** Told of what a person may want to hear of while away (core/push.ts). */
  tell: Tell
  readonly drawing: Drawing
  readonly aina: AinaDb
  readonly gate: Gate
  readonly paths: DataPaths
  /** It follows Aina's own addresses, which an admin may change. */
  readonly siteUrl: () => string
  /** The name of every host it is opened at. */
  readonly siteHosts: () => readonly string[]
  readonly now: () => Date
  /** Where npm is asked. Only tests have another place. */
  readonly npm?: string | undefined
  /** Whether an app has a folder of its own in the file library, which is kept in kinds/. */
  readonly hasFolder: (view: ReadView, app: NodeId) => boolean
  /** Built in actions/, which this may not import. */
  readonly metaFor: (session: Session, action: string, reason: string | null) => WriteMeta
  /** The restore point a version goes live after, made by snapshots/, which this may not import. */
  readonly pointBefore: GoingLiveDeps['pointBefore']
  /** Who did something, with the pictures this caller may see. null: a caller that learns names only. */
  readonly pictured: (session: Session) => ((a: ActorSnapshot) => PicturedActor) | null
  /** The server an app is developed with, in the project's terminal. */
  readonly dev: () => DevSource
  /** Whatever runs the server side of apps (server/src/backend/contract.ts), as far as building needs it. */
  readonly backend: {
    /** null: it runs programs. Otherwise why nothing runs here. */
    problem(): Promise<string | null>
    /** Loads a program once. `again`: it could not be tried now, which says nothing about the program. */
    tryOut(
      code: string,
      source: Uint8Array,
    ): Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string; readonly again?: boolean }>
  }
}

/** Progress of a push, as text for whoever ran it. */
export type Say = (line: string) => void
export type PushResult = { readonly ok: true } | { readonly ok: false; readonly why: string }

const folderOf = (app: AppRow) => `apps/${app.dir}`
const headOf = (view: Pick<ReadView, 'get'>) => view.get(appRepoTable, { branch: mainBranch })?.head ?? null

/** `檔案:行:欄 說明`, the way compilers write it, so an agent goes straight to the place. */
export const issueLine = (i: BuildIssue): string => {
  const place = [i.file, i.line, i.column].filter((x) => x !== null).join(':')
  return `${place ? `${place} ` : ''}${i.message}${i.source ? `\n    ${i.source}` : ''}`
}

export function createApps(deps: AppDeps) {
  const { gate, aina } = deps
  const iso = () => deps.now().toISOString()
  const repoOf = (id: ProjectId): Repo => repoAt(deps.paths.project(id).appRepo)

  /** One change to a project's repo at a time: what a push was checked against is still there when it lands. */
  const locks = new Map<string, Promise<unknown>>()
  function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = locks.get(key) ?? Promise.resolve()
    const mine = before.then(work, work)
    const settled = mine
      .catch(() => undefined)
      .then(() => {
        if (locks.get(key) === settled) locks.delete(key)
      })
    locks.set(key, settled)
    return mine
  }

  const appOf = (view: ReadView, nodeId: NodeId): AppRow => {
    if (view.node(nodeId).kind !== 'app') fail.invalid([{ path: 'nodeId', message: t.issues.notAnApp }])
    return view.get(appsTable, { node_id: nodeId }) ?? fail.notFound()
  }
  const visibleApps = (view: ReadView): AppRow[] => view.list(appsTable)

  /** Where a version's pages may go: what it declares and is open to it (docs/decisions/54). */
  const reachable = (node: NodeId, manifest: AppManifest): OutsideHost[] =>
    manifest.sites.flatMap((site) =>
      aina.appReach.isOpen(node, siteAddress(site)) ? (outsideHost(site, deps.siteHosts()) ?? []) : [],
    )
  /** What was decided about where an app may go: the addresses open to it, and those closed. */
  const reachOf = (node: NodeId) => {
    const all = aina.appReach.list(node)
    const open = all.flatMap(({ address }) => (aina.appReach.isOpen(node, address) ? [address] : []))
    return { open, closed: all.flatMap((r) => (r.open ? [] : [r.address])) }
  }

  // ---- building ----

  const npm = askingFor({ ask: npmAt(deps.npm), now: () => deps.now().getTime() })
  /** npm for the commands of projects, which know it as `base`. Counted with what builds ask for. */
  const npmAs = (base: string) => createMirror({ npm, base })
  const packagesFor = createPackageStore({ dir: deps.paths.packages, bundled: bundledFolder, npm })
  const devPrograms = createDevPrograms({ dev: deps.dev, packagesFor })

  /**
   * What a build is made from. The app's own folder and packages/ are hashes git has; of npm's packages it is
   * `resolved`, what this app uses, because the lockfile also changes when another app gets a package. The
   * lockfile itself is in `asked`, so that nobody works that out again while it is the same.
   */
  async function inputsAt(repo: Repo, heads: readonly string[], app: AppRow) {
    const paths = [folderOf(app), 'packages', lockfileName, 'package.json', 'pnpm-workspace.yaml', '.npmrc']
    const objects = await repo.objects(heads.flatMap((head) => paths.map((path) => `${head}:${path}`)))
    return heads.map((_, i) => {
      const found = objects.slice(i * paths.length, (i + 1) * paths.length)
      const [folder, shared, lockfile, added] = found.map((x) => x ?? 'none')
      const asked = lockfile === 'none' ? `${folder}:${shared}` : `${folder}:${shared}:${lockfile}:${added}`
      return {
        exists: found[0] !== null,
        folder: folder ?? 'none',
        own: `${folder}:${shared}`,
        asked,
        all: found.map((x) => x ?? 'none').join(':'),
        locked: found[2] !== null,
      }
    })
  }
  const inputsOf = async (repo: Repo, head: string, app: AppRow) =>
    (await inputsAt(repo, [head], app))[0] ?? fail.notFound()
  const resolvedIn = (input: string) => input.split('#')[1] ?? ''
  const resolvedOf = (plan: Plan | null) =>
    plan?.packages.length ? `#${createHash('sha256').update(JSON.stringify(plan)).digest('hex')}` : ''
  const isCurrent = (latest: AppBuild | null, asked: string) => latest !== null && askedIn(latest.input) === asked

  /** Builds that wait for npm to be back, and until when nobody tries again just by looking. */
  const waits = new Map<NodeId, number>()
  const waitMs = 60_000

  async function sourcesOf(repo: Repo, head: string, app: AppRow, locked: boolean): Promise<SourceFile[]> {
    const root = locked ? [lockfileName, 'package.json'] : []
    const entries = await repo.files(head, [`${folderOf(app)}/`, 'packages/', ...root])
    const contents = await repo.blobs(entries.map((e) => e.sha))
    return entries.map((e, i) => {
      const asText = e.path === lockfileName || isTextSource(posix.basename(e.path))
      const encoding = asText ? 'utf8' : 'base64'
      return { path: e.path, encoding, content: (contents[i] ?? Buffer.alloc(0)).toString(encoding) }
    })
  }

  // ---- covers (docs/decisions/81) ----

  const drawnCovers = createCovers(deps.drawing)
  const coverOf = (
    h: Handle | LinkHandle,
    { id, title, icon }: { readonly id: string; readonly title: string; readonly icon: string | null },
    /** null: nobody is told that there is a version, and it is the cover of an app that says nothing. */
    build: ReadyBuild | null,
  ): CoverOf => ({
    project: h.project.id,
    ...{ title, icon, color: colorsOf(id as NodeId, build?.manifest).cover, wish: build?.manifest.cover },
    own: build?.ownCover ? { ...build.ownCover, path: builds.coverPath(storeOf(h), build.id) } : null,
  })

  /** null: an app without one, whose pages stay as they are. */
  const pageLookOf = (node: NodeId, { manifest }: ReadyBuild): Look | null =>
    manifest.look
      ? { style: manifest.look.style, density: manifest.look.density ?? null, color: colorsOf(node, manifest).page }
      : null

  const coverSays = (p: DrawProblem): string => ('what' in p ? t.build.cover[p.why](p.what) : t.build.cover[p.why])
  /**
   * The cover the app's folder brings, drawn for this version. One that cannot be drawn stops nothing: what is
   * wrong with it is said, and the version has a cover of Aina's.
   */
  async function ownCoverIn(
    owner: string,
    folder: string,
    files: readonly SourceFile[],
  ): Promise<{
    readonly ownCover: { readonly cover: OwnCover; readonly bytes: Uint8Array } | null
    readonly issues: BuildIssue[]
  }> {
    const file = `${folder}/${coverFile}`
    const source = files.find((f) => f.path === file)
    if (!source) return { ownCover: null, issues: [] }
    const html = Buffer.from(source.content, source.encoding).toString('utf8')
    const failed = (...said: readonly string[]) => ({
      ownCover: null,
      issues: said.map((message) => ({ ...issue(t.build.cover.instead(message)), file })),
    })
    if (Buffer.byteLength(html) > drawingLimits.htmlBytes)
      return failed(t.build.cover.html(drawingLimits.htmlBytes / 1024))
    // Which of them it really shows is found out where it is read. This only leaves out what it never names.
    const names = (path: string) =>
      [path, encodeURI(path)].some((p) => new RegExp(`(?<![\\w%-]|[\\w%-][./])${RegExp.escape(p)}`).test(html))
    const named = files.filter(
      (f) =>
        f.path.startsWith(`${folder}/`) &&
        /\.(?:png|jpe?g|webp|svg|gif|avif|heic|bmp)$/i.test(f.path) &&
        names(f.path.slice(folder.length + 1)),
    )
    const pictures = Object.fromEntries(
      named.map((f) => [f.path.slice(folder.length + 1), Buffer.from(f.content, f.encoding).toString('base64')]),
    )
    const bytes = Object.values(pictures).reduce((sum, p) => sum + (p.length * 3) / 4, 0)
    if (named.length > coverPictures.count || bytes > coverPictures.bytes) {
      return failed(t.build.cover.pictures(coverPictures.count, coverPictures.bytes / 1024 / 1024))
    }
    const once = await drawnCovers.own(owner, html, pictures)
    // Only how busy the machine is, so it gets another turn. The version does not wait longer for its cover.
    const drawn = !once.ok && 'why' in once && once.why === 'busy' ? await drawnCovers.own(owner, html, pictures) : once
    if (drawn.ok) {
      const { type, ground, bytes } = drawn
      return { ownCover: { cover: { type: type === 'png' ? type : 'jpeg', ground }, bytes }, issues: [] }
    }
    if ('problems' in drawn) return failed(...drawn.problems.map(coverSays))
    return failed(drawn.why === 'busy' ? t.build.cover.busy : t.build.cover.lost)
  }

  const issue = (message: string): BuildIssue => ({ file: null, line: null, column: null, message, source: null })

  const running = new Set<string>()
  const attention = createAttention()

  const codeOf = (source: string) => createHash('sha256').update(source).digest('hex')
  /**
   * Why a program cannot go out, or null. Where nothing runs programs there is nothing to try it in: the
   * build stands, and publishing tries again.
   */
  async function tried(server: { code: string; source: string | Uint8Array; map: string | null }) {
    const source = typeof server.source === 'string' ? Buffer.from(server.source) : server.source
    const r = await deps.backend.tryOut(server.code, source)
    if (r.ok) return null
    if (r.again) return { again: true as const, message: text.apps.backend.busy }
    // As Bun says it when it gives up, and as the runner does when it was the one to end it (backend/host.ts).
    if (/Bun has run out of memory|it used more memory than it may/.test(r.detail)) {
      return { again: false as const, message: text.apps.backend.loadMemory }
    }
    return { again: false as const, message: text.apps.backend.load(serverPlaces(r.detail, server.map)) }
  }

  /** Builds an app at `head` unless its newest build is already of the same source. null: nothing to do. */
  function buildApp(h: Handle, meta: WriteMeta, app: AppRow, head: string): Promise<AppBuild | null> {
    const node = app.node_id as NodeId
    return inTurn(node, async () => {
      const store = storeOf(h)
      // A new build makes older ones go away, and what is live must not be one of them.
      settle(h, appOf(h.view(), node))
      const repo = repoOf(h.project.id)
      const from = await inputsOf(repo, head, app)
      const latest = builds.latest(store, node)
      if (isCurrent(latest, from.asked)) return null
      running.add(node)
      waits.delete(node)
      try {
        const facts = {
          nodeId: node,
          input: from.asked,
          commit: head,
          message: await repo.subject(head),
          by: meta.actor,
          at: iso(),
        }
        const failed = (issues: readonly BuildIssue[]) => builds.add(store, facts, { issues })
        if (!from.exists) return failed([issue(t.build.noFolder(folderOf(app)))])
        const source = { root: folderOf(app), files: await sourcesOf(repo, head, app, from.locked) }
        const { files } = source
        const owner = principalOf(h.session.actor)
        const planned = from.locked ? await planOf(owner, source) : ({ ok: true, plan: null } as const)
        const input = `${from.asked}${planned.ok ? resolvedOf(planned.plan) : ''}`
        if (planned.ok && latest && isReady(latest) && askedIn(latest.input)?.startsWith(from.own)) {
          if (resolvedIn(latest.input) === resolvedIn(input)) {
            builds.sameAs(store, latest.id, input)
            return null
          }
        }
        const manifestFile = `${folderOf(app)}/aina.json`
        const manifest = readManifest(
          manifestFile,
          files.find((f) => f.path === manifestFile)?.content ?? null,
          h.view(),
          deps.siteHosts(),
          await repo.onlyOurs(head, folderOf(app)),
        )
        const built = planned.ok ? await build(owner, source, planned.plan, packagesFor(h.project.id)) : planned
        const own = ('own' in built && built.own) || []
        // Without a look it has every screen to write again, so it is told where those are.
        const rewrite = !manifest.ok && manifest.issues.some((i) => i.code === 'no_look') ? own : []
        const issues = [...(manifest.ok ? [] : manifest.issues), ...(built.ok ? [] : built.issues), ...rewrite]
        // Without its input on record, a later look at the page builds it again.
        if ('again' in built && manifest.ok) {
          waits.set(node, deps.now().getTime() + waitMs)
          return builds.add(store, { ...facts, input: '' }, { issues })
        }
        if (!manifest.ok || !built.ok) return failed(issues)
        const server = built.server && { ...built.server, code: codeOf(built.server.source) }
        // Where nothing runs servers the page is still built. Going live looks again.
        const trial = server && !(await deps.backend.problem()) && (await tried(server))
        if (trial) {
          const file = `${folderOf(app)}/server/index.ts`
          const said = [{ ...issue(trial.message), file }]
          if (!trial.again) return failed(said)
          waits.set(node, deps.now().getTime() + waitMs)
          return builds.add(store, { ...facts, input: '' }, { issues: said })
        }
        const cover = await ownCoverIn(owner, folderOf(app), files)
        const done = { ...built, server, manifest: manifest.manifest, ownCover: cover.ownCover }
        const notices = [...built.notices, ...own, ...cover.issues]
        const added = builds.add(store, { ...facts, input }, { ...done, notices })
        if (manifest.manifest.maps) deps.maps(h.project.id, manifest.manifest.maps)
        await builds.pack(store, node)
        return added
      } finally {
        running.delete(node)
      }
    })
  }

  /** Builds every app the head changed, telling `say` as each is done. */
  async function buildAll(h: Handle, meta: WriteMeta, head: string, say: Say): Promise<void> {
    const view = h.view()
    const apps = visibleApps(view)
    if (apps.length === 0) return say(t.git.noApp)
    const results = await Promise.all(
      apps.map(async (app) => {
        const b = await buildApp(h, meta, app, head)
        if (!b) return false
        if (isReady(b)) {
          say(t.git.built(folderOf(app), b.number))
          if (b.issues.length) say([t.git.notices(b.issues.length), ...b.issues.map(issueLine)].join('\n'))
        } else say([t.git.failed(folderOf(app), b.issues.length), ...b.issues.map(issueLine)].join('\n'))
        return true
      }),
    )
    if (!results.includes(true)) say(t.git.nothingToBuild)
  }

  // ---- the repo ----

  /**
   * Records where main is now. data.db is the truth: the write goes through the committer, so it is in
   * the history and in every restore point, and the ref follows it. A crash in between leaves the ref
   * behind, and opening the project moves it (`follow`).
   */
  /** `seeded`: Aina put its own template in, whoever's look made it do so (going-live.ts). */
  function moveMain(
    h: Developer,
    meta: WriteMeta,
    from: string | null,
    to: string,
    commits: number,
    message: string,
    seeded = false,
  ) {
    commit(h, meta, storeOf(h).clock().clock, (tx) => {
      if (headOf(tx) !== from) fail.notAllowed(t.git.notFastForward)
      tx.put(appRepoTable, { branch: mainBranch, head: to })
      tx.detail({ change: 'app_pushed', commits, message, ...(seeded && { seeded }) })
    })
    repoOf(h.project.id).follow(to)
  }

  function follow(store: ProjectStore): void {
    const head = store.db.get<{ head: string }>(`SELECT head FROM ${appRepoTable.name} WHERE branch = ?`, [mainBranch])
    const repo = repoAt(store.paths.appRepo)
    if (!head || !repo.exists()) return
    try {
      repo.follow(head.head)
    } catch (e) {
      // A damaged repo, or no git here at all: the project's data must open all the same.
      console.error(`apps: the repo of ${store.id} is not where data.db says`, e)
    }
  }

  /** The handle again, able to push, or null: for the work a reader's request may do on the way. */
  const asDeveloper = (session: Session, id: ProjectId): Developer | null => {
    const h = gate.open(session, id, { mode: 'write', role: 'develop' })
    return h.ok ? h.value : null
  }

  /** Puts the template in for apps whose folder never held anything. Safe to repeat. */
  async function seed(session: Session, id: ProjectId): Promise<void> {
    await inTurn(id, async () => {
      const h = asDeveloper(session, id)
      if (!h) return
      const view = h.view()
      const repo = repoOf(id)
      const head = headOf(view)
      const apps = visibleApps(view)
      const fresh: AppRow[] = []
      for (const app of apps) if (head === null || !(await repo.everHad(head, folderOf(app)))) fresh.push(app)
      if (fresh.length === 0) return
      // Asked for again: the project may be gone since, and this makes its folder.
      repoOf(id).init()
      const message = t.git.templateCommit
      const files = templateFor(
        fresh.map((a) => a.dir),
        head === null,
      )
      const to = await repo.add(head, files, message)
      moveMain(h, deps.metaFor(session, 'apps.push', message), head, to, 1, message, true)
    })
  }

  /** What a visit by this person may build the app from. null: they may not, there is nothing yet, or npm is awaited. */
  const buildable = (session: Session, id: ProjectId, node: NodeId) => {
    const h = asDeveloper(session, id)
    const head = h && headOf(h.view())
    return h && head && (waits.get(node) ?? 0) <= deps.now().getTime() ? { h, head } : null
  }

  /** Starts whatever builds the head is missing (after a rewind, or a stop in the middle of one). */
  async function catchUp(session: Session, id: ProjectId, app: AppRow): Promise<void> {
    const node = app.node_id as NodeId
    const from = buildable(session, id, node)
    if (!from) return
    const { h, head } = from
    if (isCurrent(builds.latest(storeOf(h), node), (await inputsOf(repoOf(id), head, app)).asked)) return
    await buildApp(h, deps.metaFor(session, 'apps.build', null), app, head)
  }

  // ---- what people and agents see ----

  const labelOf = (h: Handle, app: AppRow): string => {
    const node = app.node_id as NodeId
    const wanted = [app.dir, ...Array.from({ length: 5 }, () => `${app.dir}-${crypto.randomUUID().slice(0, 6)}`)]
    return aina.apps.claimHost(h.project.id, node, wanted).label
  }

  /** What a version reads of the project. What is not there now, or in the trash, cannot be shown and so is not agreed to. */
  const exposed = (view: ReadView, app: NodeId, m: AppManifest): Exposed[] => {
    const list: Exposed[] = []
    for (const id of new Set([...m.read, ...m.write])) {
      const n = view.findNode(id)
      const kind = (['database', 'doc', 'sheet'] as const).find((k) => k === n?.kind)
      if (n && kind) list.push({ kind, id, name: n.title })
    }
    if (m.files || deps.hasFolder(view, app)) list.push({ kind: 'own', id: 'own', name: t.access.ownFiles })
    if (m.files) list.push({ kind: 'file', id: 'all', name: t.access.allFiles })
    return list
  }

  /**
   * What the live version and the newest one say they connect to. Someone the app is not open to is told
   * of neither, and only who may develop it of a version that is not live.
   */
  function connections(h: Handle, nodeId: NodeId) {
    const app = appOf(h.view(), nodeId)
    const store = storeOf(h)
    const opens = memberOpens(aina.apps.access(nodeId), h.role)
    const live = opens ? builds.find(store, app.live ?? '') : null
    const newest = atLeast(h.role, 'develop') ? builds.ready(store, nodeId)[0] : undefined
    return { live: live?.manifest?.connect, newest: newest?.manifest.connect }
  }

  /** Whether this person has a key or a login in the app that may be taken back here. */
  function keepsAny(h: Handle, nodeId: NodeId): boolean {
    const { actor } = h.session
    if (actor.kind !== 'human') return false
    const any = (holder: UserId | 'project') =>
      aina.appKeys.held(nodeId, holder).length > 0 || aina.appLogins.held(nodeId, holder).length > 0
    return any(actor.userId) || (h.project.owner === actor.userId && any('project'))
  }

  const describeAccess = (h: Handle, nodeId: NodeId, label: string, live: ReadyBuild | null) => {
    const access = aina.apps.access(nodeId)
    const link = access.level === 'link' ? access : null
    const owner = h.role === 'owner'
    const reaches = live ? reachable(nodeId, live.manifest) : []
    const { sites: ticked = [], sitesShown = [] } = link?.agreed ?? {}
    const visitorSites = reaches.filter((site) => ticked.includes(site))
    // Who let visitors reach none is not asked about new ones.
    const newSites = owner && ticked.length ? reaches.filter((site) => !sitesShown.includes(site)) : []
    const exposes = (owner && live ? exposed(h.view(), nodeId, live.manifest) : []).map((item) => ({
      ...item,
      /** Visitors do not get it until the owner agrees. */
      added: link !== null && !covers(link.agreed, item),
    }))
    return {
      level: access.level,
      /** Only the owner is given the link, and told what it shows. */
      link: owner && link ? `${deps.siteUrl()}${pathOf({ label, at: { kind: 'link', link: link.link } })}` : null,
      closesTo: owner && link ? link.closesTo : null,
      exposes,
      /** The outside sites visitors with the link can reach. */
      visitorSites: owner ? visitorSites : [],
      /** Those the owner has not been asked about for visitors. */
      newSites,
      asksForMore: exposes.some((item) => item.added) || newSites.length > 0,
      /** To the owner: nobody else can open it, or could once it is live. */
      onlyYou:
        owner && access.level === 'private' && !aina.memberGrants(h.project.id).some((m) => atLeast(m.role, 'develop')),
    }
  }

  const describeBuild = (b: AppBuild, who: ReturnType<AppDeps['pictured']>) => ({
    buildId: b.id,
    number: b.number,
    commit: b.commit,
    message: b.message,
    by: actorShortName(b.by),
    ...(who && { actor: who(b.by) }),
    at: b.at,
    /** Whether it has ever been live. */
    published: b.kept,
    requested: b.requested && {
      note: b.requested.note,
      by: actorShortName(b.requested.by),
      ...(who && { actor: who(b.requested.by) }),
      at: b.requested.at,
    },
  })

  const trialOf = async (h: Handle, build: ReadyBuild): Promise<string | null> => {
    if (!build.server) return null
    // A page whose server does not run would be half an app, so it does not go live at all.
    const off = await deps.backend.problem()
    if (off) return off
    const store = storeOf(h)
    if (!builds.find(store, build.id)) return t.issues.noBuild
    const [source, map] = [builds.server(store, build.id), builds.serverMap(store, build.id)]
    return (await tried({ code: build.server, source, map }))?.message ?? null
  }
  const sourcesAt = async (h: Handle, nodeId: NodeId, heads: readonly string[]): Promise<Source[]> =>
    inputsAt(repoOf(h.project.id), heads, appOf(h.view(), nodeId))
  const goingLive = createGoingLive({
    ...{ aina, gate, now: deps.now, metaFor: deps.metaFor, sourcesAt, trial: trialOf },
    ...{ pointBefore: deps.pointBefore, tell: deps.tell },
  })

  /** For the owner: the way back to before the last newer version, once something was written since it. */
  const rewindOffer = (h: Handle, nodeId: NodeId, title: string) => {
    const { actor, app } = h.session
    if (actor.kind !== 'human' || app || actor.userId !== h.project.owner) return null
    const store = storeOf(h)
    try {
      // The history is moved over after each write; one stopped in between is still in data.db.
      store.drain()
    } catch (error) {
      // A full disk is one reason. The page has to open all the same, and says nothing it cannot count.
      console.error(`apps: the history of ${store.id} could not be moved over, so no way back is offered`, error)
      return null
    }
    const last = upgradeOf(store, nodeId)
    if (!last) return null
    const since = writesSince(store, nodeId, last.rev)
    if (!since) return null
    const { writers, ...counted } = since
    const who = deps.pictured(h.session)
    const { point, number, before, pointAt: at } = last
    return {
      ...{ point, at, number, before, ...counted, name: t.pointName(title, number) },
      writers: writers.map((w) => ({ ...w, actor: who ? who(w.actor) : w.actor })),
      others: othersBackFrom(store, h.view(), nodeId, last.rev),
    }
  }

  /** What the owner has not seen yet of what an agent put live. */
  const noticeOf = (h: Handle, nodeId: NodeId) => {
    const { actor } = h.session
    const n = actor.kind === 'human' && actor.userId === h.project.owner ? aina.appNotices.of(nodeId) : null
    // Another version is live by now, or this one is not yet.
    if (!n || n.buildId !== appOf(h.view(), nodeId).live) return null
    const before = n.before === null ? null : builds.find(storeOf(h), n.before)
    const { nodeId: node, number, message, by, at } = n
    const opened = n.opened.filter((address) => aina.appReach.isOpen(nodeId, address))
    return {
      ...{ nodeId: node, number, message, opened, at, by: actorShortName(by), actor: deps.pictured(h.session)?.(by) },
      /** The version one press goes back to. null: nothing was live, or it is not there any more. */
      before: before?.number ? { buildId: before.id, number: before.number } : null,
    }
  }

  const settle = (h: Handle, app: AppRow): void => goingLive.settle(h, builds.find(storeOf(h), app.live ?? ''))

  const project = {
    connections,
    reachOf,
    /** Whether this address is one the app asked for in any version, or one that was decided about. */
    knows(h: Handle<'manage', 'owner'>, nodeId: NodeId, address: string): boolean {
      appOf(h.view(), nodeId)
      return (
        aina.appReach.list(nodeId).some((r) => r.address === address) ||
        builds.ready(storeOf(h), nodeId).some((b) => addressesOf(b.manifest).includes(address))
      )
    },

    /**
     * Everything about one app: where its code goes, how its builds went, what is live. `here`: whether
     * its code can be written in the terminal.
     */
    async overview(h: Handle, nodeId: NodeId, here: boolean) {
      appOf(h.view(), nodeId)
      const { session } = h
      const who = deps.pictured(session)
      await seed(session, h.project.id)
      const catching = catchUp(session, h.project.id, appOf(h.view(), nodeId))
      // An agent asks once and waits for the answer; a person's page asks again while it says "building".
      if (session.actor.kind === 'agent') await catching
      else {
        catching.catch((e) => {
          // Deleted while it was being built: nobody waits for it.
          if (!aina.wasDeleted(h.project.id)) console.error('apps: build failed to run', e)
        })
      }

      const view = h.view()
      const app = appOf(view, nodeId)
      settle(h, app)
      const store = storeOf(h)
      /** Whether the caller can run commands in the project's terminal. */
      const commands = here && (session.actor.kind !== 'agent' || gate.agentsMayUse(h.project.id, 'terminal'))
      const ready = builds.ready(store, nodeId)
      /** To someone it is not open to, an app looks as if nothing of it were live. */
      const opens = memberOpens(aina.apps.access(nodeId), h.role)
      const latest = opens ? builds.latest(store, nodeId) : null
      const live = (opens && ready.find((b) => b.id === app.live)) || null
      const label = labelOf(h, app)
      const nodes = (ids: readonly NodeId[]) =>
        ids.map((id) => {
          const n = view.findNode(id)
          return { nodeId: id, title: n?.title ?? null, kind: n?.kind ?? null }
        })
      const shown = (opens ? ready : []).slice(0, 50)
      /** Only asked for an app that has a server side: any other never waits for whatever runs those. */
      const backendOff = shown.some((b) => b.server) ? await deps.backend.problem() : null
      const versions = shown.map((b) => ({
        ...describeBuild(b, who),
        /** Whether it has a server side (`server/index.ts`). */
        server: b.server !== null,
        live: b.id === app.live,
        read: nodes(b.manifest.read),
        write: nodes(b.manifest.write),
        files: b.manifest.files,
        /** The outside sites it asks to reach, and the services its server side asks aina to call. Which it may is `reach`. */
        sites: b.manifest.sites,
        connects: Object.entries(b.manifest.connect ?? {}).map(([name, c]) => ({ name, ...c })),
        /** The addresses that going live opens to it. */
        opens: b.id === app.live ? [] : goingLive.undecided(store, b, ready).opens,
        /** From npm, with the bytes of this version that are theirs. Largest first. */
        packages: b.packages,
        previewUrl: `${deps.siteUrl()}${pathOf({ label, at: { kind: 'preview', number: b.number } })}`,
      }))
      return {
        nodeId,
        title: view.node(nodeId).title,
        basis: view.basis(),
        repo: `${deps.siteUrl()}/git/${h.project.id}.git`,
        branch: mainBranch,
        folder: folderOf(app),
        howTo: t.howTo(folderOf(app), commands),
        /** Where the app shows as it is being written, once `aina-dev` runs in its folder. */
        devUrl:
          commands && atLeast(h.role, 'develop') ? `${deps.siteUrl()}${pathOf({ label, at: { kind: 'dev' } })}` : null,
        /** Where its files are in the library now. People move and rename it, so the code never names it. */
        filesFolder: view.folderOfApp(nodeId),
        head: headOf(view),
        /** Why the server side of this app does not run here, when it has one. */
        backendOff,
        // The first build begins a moment after this answer: `catching` still reads what to build.
        building: running.has(nodeId) || (opens && !latest && buildable(session, h.project.id, nodeId) !== null),
        latest: latest && {
          ...describeBuild(latest, who),
          ok: isReady(latest),
          issues: latest.issues.map((i) => ({ ...i, text: issueLine(i) })),
        },
        /** Nobody has written anything yet: the newest build is of what Aina put in. */
        untouched: latest ? isUntouched(latest.input.split(':')[0] ?? '', app.dir) : false,
        live: live && {
          ...describeBuild(live, who),
          url: `${deps.siteUrl()}${pathOf({ label, at: { kind: 'live' } })}`,
        },
        versions,
        /** Addresses open to the app, and those its owner closed. A version reaches the open ones that it names and no others. */
        reach: opens ? reachOf(nodeId) : { open: [], closed: [] },
        /** Whether what the owner's agents push goes live by itself. */
        autoPublish: h.project.appsLiveFrom !== null,
        notice: noticeOf(h, nodeId),
        rewind: rewindOffer(h, nodeId, view.node(nodeId).title),
        /** Every host name Aina is at, for the page around the app: no link of an app's opens one of them (docs/decisions/26). */
        ...(session.actor.kind === 'human' && { ownHosts: deps.siteHosts() }),
        /** Whether there is anything to ask `apps.connections` about. */
        connects:
          Boolean(live?.manifest.connect || (atLeast(h.role, 'develop') && ready[0]?.manifest.connect)) ||
          keepsAny(h, nodeId),
        access: describeAccess(h, nodeId, label, live),
        runtimeErrors: (opens ? builds.errors(store, nodeId) : []).map((e) => ({
          ...e,
          number: ready.find((b) => b.id === e.buildId)?.number ?? null,
        })),
      }
    },

    /** The runs of an app's server, newest first. An agent reads in full only what its own requests did. */
    logs(h: Handle, nodeId: NodeId, ask: { failedOnly: boolean; runId: number | null; limit: number }) {
      appOf(h.view(), nodeId)
      const { actor } = h.session
      const me = actor.kind === 'agent' ? `agent:${actor.agentId}` : null
      const since = new Date(deps.now().getTime() - runLimits.days * 86_400_000).toISOString()
      const nameOf = (who: string) => {
        if (who === me) return text.apps.backend.you
        if (who.startsWith('trigger ')) return text.apps.backend.byTrigger
        const agent = who.startsWith('agent:') ? aina.agent(who.slice('agent:'.length) as AgentId) : null
        return agent?.name ?? aina.user(who as UserId)?.name ?? ''
      }
      let room = 64 * 1024
      const runs = listRuns(storeOf(h), nodeId, { agent: me, since, ...ask }).map((r) => {
        // What somebody else's request printed can hold their data: an agent is told how it went, and where.
        const own = me === null || r.who === me
        const said = own ? r.output : ''
        const output = said.slice(0, room)
        room -= output.length
        const build = r.mode === 'dev' ? null : builds.find(storeOf(h), r.build)
        return {
          runId: r.id,
          at: r.at,
          version: r.mode === 'dev' ? 'dev' : r.mode,
          number: build?.number ?? null,
          who: nameOf(r.who),
          ...(isLeftOut(r) && { note: text.apps.backend.leftOut }),
          request: r.what,
          status: r.status,
          ms: r.ms,
          cpuMs: r.cpu_ms,
          memoryMb: r.memory_mb,
          ...(r.failure && { error: r.failure, detail: (own ? r.detail : r.places) ?? '' }),
          ...(!r.finished && { unfinished: true }),
          ...(output && { output }),
          ...(said.length > output.length && { outputCut: true }),
          ...(!own && r.output && { outputHidden: true }),
        }
      })
      return { runs }
    },

    /**
     * What an agent opens to try the app out: the newest version that was built, or the one that is live.
     * `behind`: something newer was pushed and could not be built.
     */
    async toTry(h: Handle, nodeId: NodeId, version: 'preview' | 'live') {
      appOf(h.view(), nodeId)
      const { session } = h
      const id = h.project.id
      const preview = version === 'preview'
      if (preview && !gate.open(session, id, { mode: 'read', role: 'develop' }).ok) return fail.notFound()
      if (preview) await catchUp(session, id, appOf(h.view(), nodeId))
      const app = appOf(h.view(), nodeId)
      const store = storeOf(h)
      const opens = preview || memberOpens(aina.apps.access(nodeId), h.role)
      const build = preview ? builds.ready(store, nodeId)[0] : opens ? builds.find(store, app.live ?? '') : null
      if (!build || !isReady(build)) return fail.notAllowed(preview ? t.issues.nothingToTry : t.issues.nothingLive)
      const label = labelOf(h, app)
      const latest = preview ? builds.latest(store, nodeId) : null
      const place: AppPlace = { label, at: preview ? { kind: 'preview', number: build.number } : { kind: 'live' } }
      return {
        place,
        base: `${deps.siteUrl()}${pathOf(place)}`,
        build,
        title: h.view().node(nodeId).title,
        cover: coverOf(h, h.view().node(nodeId), build),
        behind: latest !== null && latest.id !== build.id,
      }
    },

    /**
     * The cover for whoever sees the app in the project: of the live version, and of one that says nothing where
     * they are not told what is live. `have`: the mark of the one they have.
     */
    async cover(h: Handle, nodeId: NodeId, have: string | null) {
      const app = appOf(h.view(), nodeId)
      const live = memberOpens(aina.apps.access(nodeId), h.role) ? builds.find(storeOf(h), app.live ?? '') : null
      const of = coverOf(h, h.view().node(nodeId), live && isReady(live) ? live : null)
      const { mark, mime, ground } = lookOf(of)
      if (mark === have) return { unchanged: true as const }
      const bytes = await drawnCovers.get(of)
      return {
        unchanged: false as const,
        mark,
        ground,
        picture: bytes && `data:${mime};base64,${bytes.toString('base64')}`,
      }
    },

    /** The same for an agent, of a version it may try out: what it made, to look at. */
    async coverToTry(h: Handle, nodeId: NodeId, version: 'preview' | 'live'): Promise<Picture> {
      const { cover } = await project.toTry(h, nodeId, version)
      const bytes = await drawnCovers.get(cover)
      return bytes ? new Picture(lookOf(cover).mime, bytes) : fail.notAllowed(t.issues.noCover)
    },

    /** The live version, and what of the project it shows to whoever may open it. Abort when the node is no app. */
    showing(
      h: Handle,
      nodeId: NodeId,
    ): { readonly buildId: BuildId | null; readonly exposes: readonly Exposed[]; readonly sites: readonly string[] } {
      const live = builds.find(storeOf(h), appOf(h.view(), nodeId).live ?? '')
      return live && isReady(live)
        ? { buildId: live.id, exposes: exposed(h.view(), nodeId, live.manifest), sites: live.manifest.sites }
        : { buildId: null, exposes: [], sites: [] }
    },

    /**
     * Writes a new app's first source instead of the template's (actions/starters.ts). Nothing is built or
     * published: it is built when someone opens it, and that does not put it live.
     */
    async start(
      session: Session,
      id: ProjectId,
      nodeId: NodeId,
      source: (dir: string) => readonly RepoFile[],
      reason: string,
    ) {
      await inTurn(id, async () => {
        const h = asDeveloper(session, id)
        if (!h) return fail.notFound()
        const view = h.view()
        const app = appOf(view, nodeId)
        const head = headOf(view)
        const repo = repoOf(id)
        repo.init()
        const files = new Map(templateFor([app.dir], head === null).map((f) => [f.path, f]))
        for (const f of source(app.dir)) files.set(f.path, f)
        const message = t.git.templateCommit
        const to = await repo.add(head, [...files.values()], message)
        moveMain(h, deps.metaFor(session, 'apps.push', reason), head, to, 1, message)
      })
    },

    /**
     * Puts the newest version live, or an older one that was live, for an agent that may (going-live.ts). Where
     * a person has to decide, the newest version waits for them with the agent's note. `site`: where the
     * caller opened Aina, for the address to hand to its person.
     */
    async goLive(
      h: Handle<'write', AtLeast<'develop'>>,
      meta: WriteMeta,
      nodeId: NodeId,
      { number, note }: { readonly number: number | null; readonly note: string },
      site: string | null,
    ) {
      appOf(h.view(), nodeId)
      const store = storeOf(h)
      const at = site ?? deps.siteUrl()
      // Said again with whatever comes of it: a version going live is no sign that all of it works.
      const noticesOf = (number: number) => {
        const lines = builds.numbered(store, nodeId, number)?.issues.map(issueLine) ?? []
        return lines.length ? { notices: lines } : {}
      }
      if (number !== null) {
        const done = await goingLive.goBack(h.session, h.project.id, nodeId, number, note)
        if (!done.live) return fail.notAllowed(done.why)
        const unsaved = done.noPoint && { note: t.noPointBack }
        return { live: true as const, number: done.number, opened: done.opened, ...unsaved, ...noticesOf(done.number) }
      }
      await catchUp(h.session, h.project.id, appOf(h.view(), nodeId))
      const latest = builds.latest(store, nodeId)
      if (!latest) return fail.notAllowed(t.issues.notBuiltYet)
      if (!isReady(latest)) return fail.notAllowed(t.issues.nothingToPublish)
      const done = await goingLive.newest(h.session, h.project.id, nodeId, note)
      if (done.live) return { live: true as const, number: done.number, opened: done.opened, ...noticesOf(done.number) }
      builds.request(store, latest.id, { at: iso(), note, by: meta.actor })
      const { owner, id: projectId } = h.project
      const { actor } = h.session
      // Asked for again, it is the same request. After the owner turned it down it is a new one.
      if (!latest.requested && (actor.kind !== 'human' || actor.userId !== owner)) {
        deps.tell({
          ...{ what: 'publish_asked', userId: owner, projectId, nodeId, number: latest.number, id: latest.id },
          // As the app's page and the notifications page have it: a newer version going live answers it.
          holds: () => requestIn(askedOf(store, nodeId))?.id === latest.id && aina.project(projectId)?.owner === owner,
        })
      }
      return {
        live: false as const,
        number: latest.number,
        why: done.why,
        url: publishLink(at, h.project.id, nodeId, latest.number),
        next: t.handOver,
        ...noticesOf(latest.number),
      }
    },

    /** For a person's page of notifications (docs/decisions/76): what this project's apps wait for and did wrong. */
    attention(h: Handle): readonly AppFacts[] {
      if (h.session.actor.kind !== 'human') return fail.notFound()
      return attention(storeOf(h), h.view(), deps.now())
    },

    /** What agents put live in this project that its owner has not seen. */
    notices(h: Handle) {
      const view = h.view()
      return aina.appNotices.in(h.project.id).flatMap(({ nodeId }) => {
        const node = view.findNode(nodeId)
        const notice = node && noticeOf(h, nodeId)
        return notice ? [{ projectId: h.project.id, title: node.title, ...notice }] : []
      })
    },

    /** Its owner has seen it. `number`: which version they were told of, as another may have gone live since. */
    dismissNotice(h: Handle<'read', 'owner'>, nodeId: NodeId, number: number) {
      if (aina.appNotices.of(nodeId)?.number === number && h.view().findNode(nodeId)) aina.appNotices.remove(nodeId)
      return {}
    },

    /** The owner will not put this version live. One asked for since then, which they have not seen, still waits. */
    ignoreRequest(h: Handle<'write', 'owner'>, nodeId: NodeId, buildId: BuildId) {
      appOf(h.view(), nodeId)
      const store = storeOf(h)
      const build = builds.find(store, buildId)
      if (!build || build.nodeId !== nodeId || !isReady(build)) {
        return fail.invalid([{ path: 'buildId', message: t.issues.noBuild }])
      }
      builds.dropRequests(store, nodeId, build.number)
      return { number: build.number }
    },

    /**
     * A version a person puts live, whether it is a newer one or a way back, the number of the one that is, and
     * the addresses that this opens. `landed` does so, and is for when the version is live. `there`: whether it
     * still is, for right before that.
     */
    async release(h: Handle<'write'>, nodeId: NodeId, buildId: BuildId | null) {
      const store = storeOf(h)
      const app = appOf(h.view(), nodeId)
      settle(h, app)
      const numberOf = (id: string | null) => (id ? (builds.find(store, id)?.number ?? null) : null)
      const landed = (next: ReadyBuild | null) => () => {
        // They have seen what was live, or they would not choose.
        aina.appNotices.remove(nodeId)
        if (next) goingLive.admit(h, next)
        builds.prune(store, nodeId)
      }
      const before = numberOf(app.live)
      if (buildId === null) {
        return { next: null, there: () => true, newer: false, before, opened: [], landed: landed(null) }
      }
      const next = builds.find(store, buildId)
      if (!next || next.nodeId !== nodeId || !isReady(next)) {
        return fail.invalid([{ path: 'buildId', message: t.issues.noBuild }])
      }
      const broken = await trialOf(h, next)
      if (broken !== null) return fail.notAllowed(broken)
      const { opens } = goingLive.undecided(store, next)
      const newer = isNewer(store, nodeId, next.number, before)
      const there = () => builds.find(store, next.id) !== null
      return { next, there, newer, before, opened: opens, landed: landed(next) }
    },
  }

  /** Puts what an agent just pushed live, app by app, and says of each what came of it. */
  async function publishPushed(h: Handle, from: string | null, to: string, say: Say): Promise<void> {
    const { session } = h
    const id = h.project.id
    if (session.actor.kind !== 'agent') return
    for (const app of visibleApps(h.view())) {
      const nodeId = app.node_id as NodeId
      const [after, before] = await sourcesAt(h, nodeId, from === null ? [to] : [to, from])
      if (!after) continue
      // Another app's code, or a page that nobody has written yet.
      if (before?.asked === after.asked || isUntouched(after.folder, app.dir)) continue
      const latest = builds.latest(storeOf(h), nodeId)
      // Its errors were said already. One that waits is built later, which puts nothing live.
      if (!latest || !isReady(latest)) {
        if (latest?.input === '') say(t.git.late(folderOf(app)))
        continue
      }
      let done: Outcome
      try {
        done = await goingLive.newest(session, id, nodeId, null)
      } catch (e) {
        if (!(e instanceof Abort || e instanceof RuleViolation)) throw e
        done = { live: false, number: latest.number, why: e.message }
      }
      if (done.live && done.already) continue
      say(
        done.live
          ? t.git.live(
              folderOf(app),
              done.number,
              `${deps.siteUrl()}${pathOf({ label: labelOf(h, app), at: { kind: 'live' } })}`,
            )
          : t.git.waits(folderOf(app), done.number, done.why),
      )
    }
  }

  // ---- git over HTTP ----

  /** Fetches and pushes running at once, over every project. */
  const maxGit = 8
  let busyGit = 0

  /** Pushes still arriving. */
  const landings = new Map<ProjectId, Map<string, AbortController>>()

  const caps = 'report-status side-band-64k ofs-delta object-format=sha1 agent=aina'
  const open = (session: Session, id: ProjectId): Handle | null => {
    const h = gate.open(session, id, { mode: 'read', role: 'develop' })
    return h.ok ? h.value : null
  }

  const code = {
    /** Where main is, with a folder for every app. undefined: no app here that this caller sees. */
    async main(h: Handle): Promise<string | null | undefined> {
      if (!visibleApps(h.view()).length) return undefined
      await seed(h.session, h.project.id)
      return headOf(h.view())
    },

    /** The first answer to a clone, pull or push: what main is. null: no such repo for this caller. */
    async refs(
      session: Session,
      id: ProjectId,
      service: 'git-upload-pack' | 'git-receive-pack',
      protocol: string | null,
    ) {
      if (!open(session, id)) return null
      await seed(session, id)
      const h = open(session, id)
      if (!h) return null
      const head = headOf(h.view())
      const intro = Buffer.concat([pkt(`# service=${service}\n`), Buffer.from('0000')])
      const repo = repoOf(id)
      if (service === 'git-receive-pack' || head === null) {
        const line = head
          ? `${head} refs/heads/${mainBranch}\0${caps}\n`
          : `${'0'.repeat(40)} capabilities^{}\0${caps}\n`
        return new Response(Buffer.concat([intro, pkt(line), Buffer.from('0000')]))
      }
      const body = gitStream(repo.dir, ['upload-pack', '--stateless-rpc', '--advertise-refs', repo.dir], {
        ...(protocol ? { env: { GIT_PROTOCOL: protocol } } : {}),
        timeoutMs: pushLimits.timeoutMs,
        onEnd: () => undefined,
      })
      const rest = Buffer.from(await new Response(body).arrayBuffer())
      return new Response(Buffer.concat([intro, rest]))
    },

    /** What a clone or pull asked for. 'busy' when too many are running. */
    fetch(session: Session, id: ProjectId, request: Uint8Array, protocol: string | null) {
      const h = open(session, id)
      const repo = repoOf(id)
      if (!h || !repo.exists()) return null
      if (busyGit >= maxGit) return 'busy' as const
      busyGit++
      const sent = gitStream(repo.dir, ['upload-pack', '--stateless-rpc', repo.dir], {
        ...(protocol ? { env: { GIT_PROTOCOL: protocol } } : {}),
        stdin: request,
        timeoutMs: 5 * pushLimits.timeoutMs,
        onEnd: () => {
          busyGit--
        },
      })
      return whileAllowed(sent, () => code.reads(session, id))
    },

    /** Whether this caller still sees the code: for what takes longer than being let in. */
    reads: (session: Session, id: ProjectId): boolean => open(session, id) !== null,

    /** Whether this caller may push here now, before any of the push is read. */
    mayPush(session: Session, id: ProjectId): 'yes' | 'read_only' | 'busy' | null {
      const h = gate.open(session, id, { mode: 'write', role: 'develop' })
      if (!h.ok) return h.error.code === 'read_only' && open(session, id) ? 'read_only' : null
      return busyGit >= maxGit ? 'busy' : 'yes'
    },

    /**
     * A folder of its own for a push to arrive in. Opening the project clears what a crash left there.
     * `ended` says that the project is gone and nobody waits for the rest.
     */
    landing(id: ProjectId): { readonly dir: string; readonly ended: AbortSignal } {
      const dir = join(deps.paths.project(id).incoming, `push-${newId.change()}`)
      mkdirSync(dir, { recursive: true })
      const here = landings.get(id) ?? new Map<string, AbortController>()
      const end = new AbortController()
      landings.set(id, here.set(dir, end))
      return { dir, ended: end.signal }
    },
    discard(id: ProjectId, dir: string): void {
      landings.get(id)?.delete(dir)
      if (landings.get(id)?.size === 0) landings.delete(id)
      rmSync(dir, { recursive: true, force: true })
    },

    /** Checks what arrived, lets it in, and builds. `say` is what the person or agent at the terminal reads. */
    async push(
      session: Session,
      id: ProjectId,
      wanted: { from: string | null; to: string; pack: string | null; dir: string },
      accepted: () => void,
      say: Say,
    ): Promise<PushResult> {
      busyGit++
      try {
        const landed = await inTurn(id, async () => {
          const early = asDeveloper(session, id)
          if (!early) return { ok: false as const, why: text.errors.notFound }
          const repo = repoOf(id)
          repo.init()
          if (headOf(early.view()) !== wanted.from) return { ok: false as const, why: t.git.notFastForward }
          const seen = await inspect(repo, wanted.dir, wanted.pack, wanted.from, wanted.to)
          if (!seen.ok) return seen
          seen.quarantine.keep()
          const message = await repo.subject(wanted.to)
          const commits = await repo.count(wanted.from, wanted.to)
          // Asked again: the checks took time, and access may have been taken back meanwhile.
          const h = asDeveloper(session, id)
          if (!h) return { ok: false as const, why: text.errors.notFound }
          const meta = deps.metaFor(session, 'apps.push', message || t.git.onlyMain)
          moveMain(h, meta, wanted.from, wanted.to, commits, message)
          // The push is in by now; packs left unjoined are only slower to read.
          await repo.tidy().catch((e) => console.error(`apps: could not tidy the repo of ${id}`, e))
          return { ok: true as const, h, meta }
        })
        if (!landed.ok) return landed
        accepted()
        await buildAll(landed.h, landed.meta, wanted.to, say)
        await publishPushed(landed.h, wanted.from, wanted.to, say)
        return { ok: true }
      } catch (e) {
        if (e instanceof Abort || e instanceof RuleViolation) return { ok: false, why: e.message }
        // Deleted half way, its repo broke under what was running.
        if (aina.wasDeleted(id)) return { ok: false, why: text.errors.notFound }
        throw e
      } finally {
        busyGit--
      }
    },
  }

  // ---- apps at their addresses ----

  /**
   * What stands at an app's address, for as long as one request: the handle in it says who may see it now.
   * null for everything they may not open, whatever the reason.
   */
  function standing(
    h: Handle | LinkHandle,
    nodeId: NodeId,
    number: number | null,
    view = h.view(),
    /** The version a server program was started from: that one, for as long as the app is still there. */
    running?: BuildId,
  ) {
    const node = view.findNode(nodeId)
    const app = node && view.get(appsTable, { node_id: nodeId })
    if (!node || !app) return null
    const store = storeOf(h)
    // Nothing live, or no such number: nothing of it runs any more either.
    const now = number === null ? builds.find(store, app.live ?? '') : builds.numbered(store, nodeId, number)
    const found = now && running ? builds.find(store, running) : now
    if (!now || !found || found.nodeId !== nodeId || !isReady(found)) return null
    // A preview is of one version.
    if (number !== null && found.id !== now.id) return null
    return {
      projectId: h.project.id,
      nodeId,
      /** Writes down one run of its server, for `apps.logs`. */
      ran(run: AppRun | LeftOut): void {
        if ('leftOut' in run) {
          addLeftOut(store, nodeId, run, deps.now())
          return
        }
        const map = run.unit.mode === 'dev' ? (devPrograms.last(nodeId)?.program?.map ?? null) : null
        const places = (said: string) =>
          withoutKeys(serverPlaces(said, map ?? builds.serverMap(store, run.unit.build as BuildId)))
        const detail = run.failure ? places(run.failure.detail) : ''
        const at = run.failure?.detail.match(/\bserver\.js:\d{1,9}:\d{1,9}\b/g) ?? []
        const only = [...new Set(at)].slice(0, 5).map(places).join(', ')
        addRun(store, nodeId, { ...run, output: places(run.output) }, detail, only, deps.now())
      },
      title: node.title,
      icon: node.icon,
      cover: coverOf(h, node, found),
      look: pageLookOf(nodeId, found),
      folder: folderOf(app),
      build: found,
      file: (path: string) => builds.file(store, found.id, path),
      /** The program of its server, when it has one (backend/contract.ts). */
      program: found.server
        ? {
            source: () => Promise.resolve(builds.server(store, found.id)),
            /** What it said, with the places turned back into the source's. */
            places: (said: string) => serverPlaces(said, builds.serverMap(store, found.id)),
          }
        : null,
      files: () => builds.fileNames(store, found.id),
      /** An error from someone's browser, its places turned back into the source's. */
      report(e: { message: string; stack: string; path: string }): void {
        const stack = withoutKeys(originalPlaces(e.stack, builds.map(store, found.id)))
        const [message, path] = [withoutKeys(e.message), withoutKeys(e.path)]
        builds.addError(store, nodeId, { buildId: found.id, message, stack, path }, iso())
      },
    }
  }

  /**
   * What stands there for someone with an account, whether or not it runs now. null: nothing they may open.
   * In development it is whatever runs in the project's terminal, for who may run commands there. What it may
   * read is what the newest build declares, since only a build is checked.
   */
  function standingFor(session: Session, { label, at }: AppPlace, running?: BuildId) {
    const host = aina.apps.host(label)
    if (!host || at.kind === 'link') return null
    const live = at.kind === 'live'
    const h = gate.open(session, host.projectId, { mode: 'read', role: live ? 'view' : 'develop' })
    if (!h.ok || (live && !memberOpens(aina.apps.access(host.nodeId), h.value.role))) return null
    // Once for all of it: it goes through every node, and a page in development asks for hundreds of files.
    const view = h.value.view()
    const newest = at.kind === 'dev' ? builds.ready(storeOf(h.value), host.nodeId)[0] : null
    if (newest === undefined) return null
    const number = at.kind === 'preview' ? at.number : (newest?.number ?? null)
    // A request that began on an older program in development goes on with what the newest build declares.
    const found = standing(h.value, host.nodeId, number, view, at.kind === 'dev' ? undefined : running)
    if (!found) return null
    const app = at.kind === 'dev' ? inDevelopment(found) : found
    // The app's folder is called this, and agents see the library: a title kept from them stays out of it.
    const hidden = [view.node(app.nodeId), ...view.ancestors(app.nodeId)].some((n) => n.agent_hidden === 1)
    const page = { id: app.nodeId, title: hidden ? null : app.title }
    const runs = appsRun(h.value.project.lifecycle)
    const sites = reachable(host.nodeId, app.build.manifest)
    return { runs, app: { ...app, sites, scope: scopeOf(host.projectId, page, app.build.manifest, !live) } }
  }

  /** The newest build, with the program of the server in the terminal in place of its own. */
  function inDevelopment(app: NonNullable<ReturnType<typeof standing>>): NonNullable<ReturnType<typeof standing>> {
    const dev = devPrograms.last(app.nodeId)
    const made = dev?.program
    return {
      ...app,
      build: { ...app.build, id: dev?.id ?? app.build.id },
      program: made
        ? {
            source: () => Promise.resolve(made.source),
            places: (said: string) => serverPlaces(said, made.map),
          }
        : null,
    }
  }

  const web = {
    /**
     * What of an app runs with nobody there: its live version, unless a service that one connects to is closed
     * to it. `session`: the automation's own.
     */
    unattended(session: Session, projectId: ProjectId, nodeId: NodeId): Unattended {
      const no = (why: AppStanding) => ({ ok: false, why }) as const
      const h = gate.open(session, projectId, { mode: 'read', role: 'use' })
      const node = h.ok ? h.value.view().findNode(nodeId) : null
      const app = h.ok && node && h.value.view().get(appsTable, { node_id: nodeId })
      if (!h.ok || !node || !app) return no('app_gone')
      const live = builds.find(storeOf(h.value), app.live ?? '')
      if (!live || !isReady(live)) return no('app_not_live')
      if (!live.server) return no('app_no_server')
      const connects = Object.values(live.manifest.connect ?? {})
      if (connects.some((c) => !aina.appReach.isOpen(nodeId, c.url))) return no('app_shut_off')
      return { ok: true, build: live.id, place: { label: labelOf(h.value, app), at: { kind: 'live' } } }
    },
    /**
     * Gets the server of an app in development up to what its terminal has now. `id` is what `at` will say
     * is running. A string: why there is none, for whoever writes it. null: nothing they may open.
     */
    async prepareDev(session: Session, place: AppPlace) {
      const found = standingFor(session, place)
      if (!found?.runs) return null
      const { app } = found
      const dev = await devPrograms.current({
        projectId: app.projectId,
        nodeId: app.nodeId,
        root: app.folder,
        base: pathOf(place),
        owner: principalOf(session.actor),
      })
      if (!dev) return { ok: false as const, why: 'off' as const, detail: text.apps.page.devBody(app.folder) }
      if (dev.problem !== null) return { ok: false as const, why: 'build' as const, detail: dev.problem }
      return dev.program ? { ok: true as const, id: dev.id } : null
    },
    /** For someone with an account. null as well for an app that is stopped because its project is archived. */
    at(session: Session, place: AppPlace) {
      const found = standingFor(session, place)
      return found?.runs ? found.app : null
    },
    /**
     * The same for a request that began on version `running`, which may have been replaced since: what is
     * under way is finished with what that version declared.
     */
    during(session: Session, place: AppPlace, running: BuildId) {
      const found = standingFor(session, place, running)
      return found?.runs ? found.app : null
    },
    /** Whether they may open it and it is only stopped, which is the one reason they are told. */
    archived(session: Session, place: AppPlace): boolean {
      return standingFor(session, place)?.runs === false
    },
    /** For whoever has the link in this address, which is all that is known of them. */
    atLink(place: AppPlace) {
      const host = aina.apps.host(place.label)
      const h = host && place.at.kind === 'link' ? gate.openLink(host.projectId, host.nodeId, place.at.link) : null
      const app = h && standing(h, h.nodeId, null)
      if (!app) return app
      const ticked = h.agreed.sites ?? []
      const sites = reachable(app.nodeId, app.build.manifest).filter((site) => ticked.includes(site))
      return { ...app, sites, scope: visitorScope(app.projectId, app.nodeId, app.build.manifest, h.agreed) }
    },
    me(session: Session, at: { projectId: ProjectId; build: ReadyBuild }, preview: boolean) {
      const { actor } = session
      const who =
        actor.kind === 'agent'
          ? { id: actor.agentId, name: aina.agent(actor.agentId)?.name ?? '' }
          : { id: principalOf(actor), name: aina.user(principalOf(actor))?.name ?? '' }
      const may = gate.open(session, at.projectId, { mode: 'write', role: 'use' })
      // The page keeps this answer, and an agent whose tab a person has now writes again when it is back.
      const canWrite = !preview && (may.ok || may.error.code === 'not_allowed')
      return { ...who, preview, canWrite }
    },
    /** Places in what a build says, turned back into the source's. */
    places(session: Session, at: { projectId: ProjectId; buildId: BuildId }, said: string): string {
      const h = gate.open(session, at.projectId, { mode: 'read', role: 'view' })
      return h.ok ? originalPlaces(said, builds.map(storeOf(h.value), at.buildId)) : said
    },
  }

  /** A rewind takes the code along (snapshots/engine.ts). */
  const inStep = {
    before(store: ProjectStore, prepared: Db, rev: number): void {
      const read = (db: Db) =>
        db.get<{ head: string }>(`SELECT head FROM ${appRepoTable.name} WHERE branch = ?`, [mainBranch])?.head ?? null
      const [now, then] = [read(store.db), read(prepared)]
      if (now === null || now === then) return
      // Nothing is taken away: main goes forward to a commit that holds what was there then.
      const head = repoAt(store.paths.appRepo).commitAgain(then, now, t.git.rewindCommit)
      prepared.run(
        `INSERT INTO ${appRepoTable.name} (branch, head, _rev) VALUES (?, ?, ?)
         ON CONFLICT (branch) DO UPDATE SET head = excluded.head, _rev = excluded._rev`,
        [mainBranch, head, rev],
      )
    },
    after: follow,
  }

  /** Cleans up after every app of a project (docs/decisions/73). Safe to repeat, and lets others in on the way. */
  async function tidy(store: ProjectStore): Promise<void> {
    builds.sweep(store)
    for (const node of builds.nodes(store)) {
      while (builds.prune(store, node) > 0) await new Promise<void>((resolve) => setImmediate(resolve))
      await inTurn(node, () => builds.pack(store, node))
    }
  }
  /** Something that kept old versions is gone. */
  const prune = (store: ProjectStore): void => {
    for (const node of builds.nodes(store)) builds.prune(store, node)
  }

  /**
   * The project was deleted: pushes and clones of it are cut off. A build is not. It ends by itself within its
   * limits, in a process that has nothing of the project but what it was given. Then the store is gone
   * (store/project-store.ts), so nothing of it is kept.
   */
  async function forget(id: ProjectId, at: ReturnType<DataPaths['project']>): Promise<void> {
    for (const end of landings.get(id)?.values() ?? []) end.abort()
    await endGit(at.appRepo)
    await locks.get(id)
  }

  return {
    project,
    code,
    web,
    covers: { get: drawnCovers.get, look: lookOf },
    npmAs,
    inStep,
    follow,
    prune,
    tidy,
    forget,
  }
}
export type Apps = ReturnType<typeof createApps>
export type AppOverview = Awaited<ReturnType<Apps['project']['overview']>>
export type { AppPlace }

/** The addresses in an error hold keys to the app's files, or the code of its link, and whoever reads it is someone else. */
const withoutKeys = (s: string) =>
  s
    .replace(/(\/link\/)[\w-]{32}/g, '$1…')
    .replace(/(_aina\/(?:p|file|map)\/)[^\s"'<>()/]+(?:[^\s"'<>()]*(?=\/))?/g, '$1…')

/** A place in one of the platform's maps, as whoever wrote the app knows the file. null: not in the map. */
function sourcePlace(source: SourceMap, line: string, column: string): string | null {
  const e = source.findEntry(Number(line) - 1, Number(column) - 1)
  if (!('originalSource' in e) || !e.originalSource) return null
  const file = e.originalSource
    .replace(/^(?:repo|npm):/, '')
    .replace(/^platform:.*\/node_modules\//, '')
    .replace(/^platform:.*\/sdk\/src\//, '@aina/sdk/')
  return `${file}:${e.originalLine + 1}:${e.originalColumn + 1}`
}
const mapOf = (map: string | null): SourceMap | null => {
  if (map === null) return null
  try {
    return new SourceMap(JSON.parse(map))
  } catch {
    return null
  }
}

/** The same for what a program of an app's server says, which calls its file `server.js` (backend/contract.ts). */
export function serverPlaces(said: string, map: string | null): string {
  const source = mapOf(map)
  if (!source) return said
  return said.replace(
    /(?:file:\/\/)?[^\s()'"]*\bserver\.js:(\d+):(\d+)/g,
    (whole, line, column) => sourcePlace(source, line, column) ?? whole,
  )
}

/**
 * `https://…/app/trip/_aina/p/…/app-HASH.js:1:2345` → `apps/trip/src/main.tsx:12:5`. The map stays on the server; where the
 * platform's own packages are on its disk is cut out.
 */
export function originalPlaces(stack: string, map: string | null): string {
  const source = mapOf(map)
  if (!source) return stack
  return stack.replace(
    /(?:https?:\/\/[^\s()]+)?\/app-[A-Z0-9]+\.js:(\d+):(\d+)/g,
    (whole, line, column) => sourcePlace(source, line, column) ?? whole,
  )
}
