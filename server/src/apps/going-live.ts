/**
 * Whether an agent's version of an app may go live, and putting it there (docs/decisions/54). Everything
 * that has to be waited for is found out first. Then, in one piece of code that nothing else can run in the
 * middle of, all that others may have changed meanwhile is looked at again and the version goes live.
 */
import { commit, type WriteMeta } from '../changes/committer'
import type { AtLeast } from '../core/access'
import { type ActorSnapshot, principalOf, type Session } from '../core/actor'
import {
  type AppBuild,
  type AppManifest,
  addressesOf,
  appRepoTable,
  appsTable,
  isReady,
  type ReadyBuild,
} from '../core/apps'
import { fail } from '../core/errors'
import type { NodeId, ProjectId, UserId } from '../core/ids'
import type { Tell } from '../core/push'
import { text } from '../core/text'
import { type Gate, type Handle, storeOf, type WriteHandle } from '../gate/gate'
import type { ReadView } from '../gate/view'
import type { AinaDb } from '../store/aina-db'
import { failpoint } from '../store/failpoint'
import type { ProjectStore } from '../store/project-store'
import { builds } from './builds'
import { type Choice, choicesOf, isNewer, lastRewind, never, type When } from './published'

type Developer = WriteHandle<AtLeast<'develop'>>
/**
 * What an app was at one commit, by hash: its own folder, what a build is asked for (`inputsOf`), and with `all`
 * also what decides which packages an agent gets when it adds one.
 */
export type Source = { readonly folder: string; readonly asked: string; readonly all: string }
const nothing: Source = { folder: 'none', asked: 'none', all: 'none' }
export const askedIn = (input: string) => input.split('#', 1)[0] ?? ''

/** Why a version waits for a person instead, as whoever asked is told. */
type Held = keyof typeof text.apps.held
export type Outcome =
  | {
      readonly live: true
      readonly number: number
      readonly opened: readonly string[]
      readonly already: boolean
      /** It went back to an older version, and no restore point could be made first. */
      readonly noPoint?: true
    }
  | { readonly live: false; readonly number: number | null; readonly why: string }

export type GoingLiveDeps = {
  /** Told of a version an agent put live (core/push.ts). */
  readonly tell: Tell
  readonly aina: AinaDb
  readonly gate: Gate
  readonly now: () => Date
  readonly metaFor: (session: Session, action: string, reason: string | null) => WriteMeta
  /** The restore point a version goes live after (snapshots/engine.ts). null: none could be made. */
  readonly pointBefore: (
    h: Handle,
    by: ActorSnapshot,
    app: { readonly nodeId: NodeId; readonly number: number },
  ) => { readonly id: string; readonly drop: () => void } | null
  readonly sourcesAt: (h: Handle, nodeId: NodeId, commits: readonly string[]) => Promise<readonly Source[]>
  /** Why the server side of a version does not run, tried now. null: it does, or there is none. */
  readonly trial: (h: Handle, build: ReadyBuild) => Promise<string | null>
}

type Push = When & {
  readonly by: ActorSnapshot
  readonly seeded: boolean
  readonly before: string | null
  readonly after: string
}

/** How many pushes are looked at at once. */
const page = 50

const ownerOf = (by: ActorSnapshot): UserId =>
  (by.kind === 'agent' ? by.onBehalfOf.userId : by.kind === 'human' ? by.userId : '') as UserId

/** The moves of main before `rev`, newest first. The log keeps those from before a rewind as well. */
const pushesBefore = (store: ProjectStore, rev: number): Push[] =>
  store.log
    .all<{ rev: number; at: string; actor: string; seeded: number | null; before: string | null; after: string }>(
      `SELECT c.rev, c.at, c.actor, json_extract(c.detail, '$.seeded') AS seeded,
         json_extract(r.before, '$.head') AS before, json_extract(r.after, '$.head') AS after
       FROM change_rows r JOIN changes c ON c.id = r.change_id
       WHERE r.tbl = ? AND r.after IS NOT NULL AND r.rev < ? ORDER BY r.rev DESC LIMIT ?`,
      [appRepoTable.name, rev, page],
    )
    .map(({ rev, at, seeded, actor, before, after }) => ({
      ...{ rev, at, before, after, by: JSON.parse(actor) as ActorSnapshot },
      seeded: seeded === 1,
    }))

export function createGoingLive(deps: GoingLiveDeps) {
  const { aina, gate } = deps

  const open = (session: Session, id: ProjectId): Developer => {
    const h = gate.open(session, id, { mode: 'write', role: 'develop' })
    return h.ok ? h.value : fail.notFound()
  }
  const appIn = (view: Pick<ReadView, 'get'>, nodeId: NodeId) =>
    view.get(appsTable, { node_id: nodeId }) ?? fail.notFound()
  const headIn = (view: Pick<ReadView, 'get'>) => view.get(appRepoTable, { branch: 'main' })?.head ?? null

  /** Whoever this is may put versions live here at all. */
  function mayAtAll(h: Developer): Held | null {
    const { actor } = h.session
    if (actor.kind !== 'agent') return 'person'
    if (principalOf(actor) !== h.project.owner) return 'not_owners'
    return h.project.appsLiveFrom === null ? 'by_hand' : null
  }

  /** An agent never sees what is kept from agents, so a node it cannot find may be one of those. */
  const seesAll = (view: ReadView, m: AppManifest) => [...m.read, ...m.write].every((id) => view.findNode(id) !== null)

  const takenDown = (app: { readonly live: string | null }, [last]: readonly Choice[]) =>
    app.live === null && last !== undefined && last.byPerson && last.number === null

  /** The last time a person chose what is live, by publishing or by going back in time. */
  function personChose(store: ProjectStore, choices: readonly Choice[]): When {
    const [published, rewound] = [choices.find((c) => c.byPerson) ?? never, lastRewind(store)]
    return published.rev > rewound.rev ? published : rewound
  }

  /**
   * The push that made this version, or why there is none to go by: some of it came from anybody but the
   * project's owner or their agents. Followed back from push to push, until what is live now or the start of
   * the repo.
   */
  async function provenance(h: Developer, nodeId: NodeId, now: Source): Promise<Push | 'others_work' | 'unknown'> {
    const store = storeOf(h)
    // From the commit it was built from: a build is also used for later source that comes to the same.
    const build = builds.find(store, appIn(h.view(), nodeId).live ?? '')
    const [live] = build ? await deps.sourcesAt(h, nodeId, [build.commit]) : []
    const running = build && askedIn(build.input)
    let wanted = now.all
    let own: Push | null = null
    let first: Push | null = null
    let reached = false
    // Without a change to the app's own code it is as old as the oldest shared code it brings: a push made for
    // another app is no reason to bring back what the owner replaced.
    const made = () => own ?? first ?? ('unknown' as const)
    for (let pushes = pushesBefore(store, Number.MAX_SAFE_INTEGER); pushes.length; ) {
      const commits = [...new Set(pushes.flatMap((p) => (p.before === null ? [p.after] : [p.before, p.after])))]
      const sources = await deps.sourcesAt(h, nodeId, commits)
      const at = new Map(commits.map((commit, i) => [commit, sources[i] ?? nothing]))
      for (const push of pushes) {
        if (first && wanted === live?.all) return made()
        const [before, after] = [at.get(push.before ?? '') ?? nothing, at.get(push.after) ?? nothing]
        // After a rewind main holds what an older push left, so those between have no part in it.
        if (after.all !== wanted || before.all === after.all) continue
        if (!push.seeded && ownerOf(push.by) !== h.project.owner) return 'others_work'
        // From here back it is what the live version was already found to be the same as: still whose, but not when.
        reached ||= first !== null && after.asked === running
        if (!reached) {
          first = push
          if (before.folder !== after.folder) own ??= push
        }
        if (push.before === null) return made()
        wanted = before.all
      }
      pushes = pushesBefore(store, pushes.at(-1)?.rev ?? 0)
    }
    return wanted === live?.all ? made() : 'unknown'
  }

  /** The addresses of a version that nothing was decided about, and those of them that going live opens. */
  function undecided(store: ProjectStore, build: ReadyBuild, ready = builds.ready(store, build.nodeId)) {
    const decided = new Set(aina.appReach.list(build.nodeId).map((r) => r.address))
    // Named by a version that was live and still undecided, it was never agreed to: nobody decides that now either.
    const named = new Set(ready.flatMap((b) => (b.kept ? addressesOf(b.manifest) : [])))
    const all = addressesOf(build.manifest).filter((address) => !decided.has(address))
    return { all, opens: all.filter((address) => !named.has(address)) }
  }

  /** Writes what a version about to be live may reach, and keeps the version from now on. */
  function admit(h: Handle, build: ReadyBuild): string[] {
    const store = storeOf(h)
    const { all, opens } = undecided(store, build)
    const row = { nodeId: build.nodeId, projectId: h.project.id, at: deps.now().toISOString() }
    for (const address of all) aina.appReach.set({ ...row, address, open: opens.includes(address) })
    builds.keep(store, build.id, row.at)
    return opens
  }

  /**
   * Finishes a version a person put live when Aina stopped right after: it is kept from now on, and reaches
   * what they agreed to. An agent's is made ready first. Before anything takes its place, or it would never be.
   */
  function settle(h: Handle, live: AppBuild | null): void {
    if (live && isReady(live) && !live.kept) admit(h, live)
  }

  /**
   * Makes a version the live one, after a restore point of the project as it is now. A newer version does not
   * go live without one. Going back to an older one is never held up: that is how harm is stopped.
   */
  function put(session: Session, h: Developer, build: ReadyBuild, was: AppBuild | null, reason: string): Outcome {
    settle(h, was)
    const meta = deps.metaFor(session, 'apps.publish', reason)
    const at = deps.now().toISOString()
    const before = was?.number ?? null
    const point = deps.pointBefore(h, meta.actor, { nodeId: build.nodeId, number: build.number })
    if (!point && isNewer(storeOf(h), build.nodeId, build.number, before)) return held(build.number, 'no_point')
    const another = aina.appNotices.of(build.nodeId) !== null
    let done: Outcome
    try {
      failpoint('publish.after_point')
      // Aina.db first, and in one piece: stopped before the version is live, the next try finds the addresses
      // it opened in the notice, which nobody is shown until then.
      const opened = aina.transaction(() => {
        const opened = admit(h, build)
        aina.appNotices.put({
          ...{ nodeId: build.nodeId, projectId: h.project.id, buildId: build.id, number: build.number },
          ...{ before: was?.id ?? null, message: reason, by: meta.actor, opened, at },
        })
        return opened
      })
      commit(h, meta, storeOf(h).clock().clock, (tx) => {
        tx.put(appsTable, { ...appIn(tx, build.nodeId), live: build.id })
        const detail = { change: 'app_published', number: build.number, before } as const
        tx.detail({ ...detail, ...(opened.length && { opened }), ...(point && { point: point.id }) })
      })
      done = { live: true, number: build.number, opened, already: false, ...(!point && { noPoint: true as const }) }
    } catch (e) {
      point?.drop()
      throw e
    }
    // Only now: until the version is live, nothing but its place among the newest would keep it.
    builds.prune(storeOf(h), build.nodeId)
    const { owner, id: projectId } = h.project
    deps.tell({
      ...{ what: 'app_live', userId: owner, projectId, nodeId: build.nodeId, another },
      id: `${build.nodeId}:${build.number}`,
      // Until they have seen it, and while the project is still theirs.
      holds: () =>
        aina.appNotices.of(build.nodeId)?.number === build.number && aina.project(projectId)?.owner === owner,
    })
    return done
  }

  /** The last time anybody went back to an older version. */
  const wentBack = (choices: readonly Choice[]): When =>
    choices.find((c) => c.number !== null && c.before !== null && c.number < c.before) ?? never

  /**
   * The newest version, which has to be of what main holds now. `reason`: why, by an agent that asks for this
   * one. null: a push was all there was, and it may have been for another app.
   */
  async function newest(session: Session, id: ProjectId, nodeId: NodeId, reason: string | null): Promise<Outcome> {
    // Main may move while this is found out. What moved it does this too, so there is no need to go on for long.
    for (let round = 0; round < 3; round++) {
      const early = open(session, id)
      const head = headIn(early.view())
      const build = builds.latest(storeOf(early), nodeId)
      if (!head || !build || !isReady(build)) return held(build?.number ?? null, 'outdated')
      if (appIn(early.view(), nodeId).live === build.id) return already(build.number)
      const no = mayAtAll(early)
      if (no) return held(build.number, no)
      const [now] = await deps.sourcesAt(early, nodeId, [head])
      if (askedIn(build.input) !== now?.asked) return held(build.number, 'outdated')
      const from = await provenance(early, nodeId, now)
      if (typeof from === 'string') return held(build.number, from)
      const broken = await deps.trial(early, build)
      if (broken !== null) return { live: false, number: build.number, why: broken }

      // From here on nothing is waited for, so nothing else gets in between.
      const h = open(session, id)
      const view = h.view()
      const app = appIn(view, nodeId)
      const store = storeOf(h)
      if (headIn(view) !== head || builds.latest(store, nodeId)?.id !== build.id) continue
      if (app.live === build.id) return already(build.number)
      const choices = choicesOf(store, nodeId)
      const chosen = personChose(store, choices)
      const why =
        mayAtAll(h) ??
        (h.project.owner !== early.project.owner ? 'not_owners' : null) ??
        ([from.at, build.at].some((at) => at < (h.project.appsLiveFrom ?? '')) ? 'before' : null) ??
        (seesAll(view, build.manifest) ? null : 'node') ??
        (takenDown(app, choices) ? 'taken_down' : null) ??
        // The build as well: one from before is also used for later source that comes to the same.
        (from.rev <= chosen.rev || build.at < chosen.at ? 'person_chose' : null) ??
        (reason === null && from.rev <= wentBack(choices).rev ? 'went_back' : null)
      if (why) return held(build.number, why)
      return put(session, h, build, builds.find(store, app.live ?? ''), reason ?? build.message)
    }
    return held(null, 'outdated')
  }

  /** Back to a version that was live: the one a person chose last, or any that was live after it. */
  async function goBack(
    session: Session,
    id: ProjectId,
    nodeId: NodeId,
    number: number,
    reason: string,
  ): Promise<Outcome> {
    const early = open(session, id)
    const gone = () => fail.invalid([{ path: 'number', message: text.apps.issues.noBuild }])
    const build = builds.numbered(storeOf(early), nodeId, number)
    if (!build || !isReady(build)) return gone()
    if (appIn(early.view(), nodeId).live === build.id) return already(number)
    const broken = await deps.trial(early, build)

    const h = open(session, id)
    const view = h.view()
    const app = appIn(view, nodeId)
    const store = storeOf(h)
    if (app.live === build.id) return already(number)
    // It is an old one, and others went live or were built meanwhile.
    if (!builds.find(store, build.id)) return gone()
    const choices = choicesOf(store, nodeId)
    const chosen = personChose(store, choices)
    const since = choices.filter((c) => c.rev > chosen.rev).flatMap((c) => [c.number, c.before])
    const why =
      mayAtAll(h) ??
      (takenDown(app, choices) ? 'taken_down' : null) ??
      (build.kept && since.includes(number) ? null : 'not_back') ??
      (seesAll(view, build.manifest) ? null : 'node')
    if (why) return held(number, why)
    if (broken !== null) return { live: false, number, why: broken }
    return put(session, h, build, builds.find(store, app.live ?? ''), reason)
  }

  const already = (number: number): Outcome => ({ live: true, number, opened: [], already: true })
  const held = (number: number | null, why: Held): Outcome => ({ live: false, number, why: text.apps.held[why] })

  return { newest, goBack, admit, settle, undecided }
}
export type GoingLive = ReturnType<typeof createGoingLive>
