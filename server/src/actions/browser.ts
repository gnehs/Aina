/**
 * aina's side of the browser: whose browser it is, whether an agent may act right now, and what the
 * person is shown. The browser program (server/src/browser/) does as it is told and knows none of this.
 *
 * One browser belongs to one person in one project. In it, each of their agents has a lane of tabs, and
 * the person has their own. A lane is `on` (the agent acts), `paused`, or `human` (the person has taken
 * over). Every change of that raises the lane's `turn`; an answer from an earlier turn is thrown away,
 * so nothing seen or done while the person was in control ever reaches the agent.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentLook, DevtoolsAnswer, DevtoolsWant } from '../browser/devtools-types'
import type { Answer, Link } from '../browser/link'
import type {
  AgentAction,
  BrowserEvent,
  Dots,
  Events,
  FailureCode,
  GraphicsReport,
  HumanInput,
  Inspected,
  PageSize,
  ProfileKey,
  RequestName,
  Requests,
  Spot,
  TabId,
  TabInfo,
} from '../browser/protocol'
import { type Grantee, granteeOf, type Session } from '../core/actor'
import { type Ahead, arrived, everyMs, newAhead } from '../core/ahead'
import type { BrowserLogEntry, BrowserLogKind, BrowserState } from '../core/browse'
import type { FindStep, Found, SiteChange, Under } from '../core/browse-view'
import { Abort, fail } from '../core/errors'
import type { AgentId, FileId, ProjectId, SecretId, UserId } from '../core/ids'
import type { HangUp } from '../core/live'
import {
  judged,
  newPace,
  type Pace,
  type PaceChoice,
  paceChoices,
  pacing,
  pictureDropped,
  pictureShown,
  restarted,
} from '../core/pace'
import { Picture } from '../core/picture'
import type { Tell } from '../core/push'
import type { OpenedAddress } from '../core/reach'
import type { GivenSettings } from '../core/settings'
import { inLanguage, serverLanguage } from '../core/speaking'
import { placed } from '../core/tab-row'
import { text } from '../core/text'
import { anyToken, type Gate, type Handle } from '../gate/gate'
import type { Told } from '../programs/config'
import { isGone } from '../programs/link'
import { ProgramFailure } from '../programs/wire'
import type { AinaDb } from '../store/aina-db'
import { createAppPreviews } from './app-previews'
import { type AppTabDeps, type AppTabInfo, type AppWish, createAppTabs } from './browser-apps'
import { devtoolsText } from './browser-devtools'
import type { FaceBook } from './faces'
import type { Files } from './files'
import { createKept } from './kept'
import { type FinishUpload, receiveFile } from './receiving'
import type { Filling, Secrets, SiteQuestion } from './secrets'
import { writeMetaFor } from './services'

export const browserPolicy = {
  approvalMs: 10 * 60_000,
  maxApprovals: 5,
  /** Longest an agent's call waits for the person: Bun drops a request that is quiet for a minute. */
  maxWaitSeconds: 50,
  /** An agent counts as working for this long after its last call. */
  actingMs: 15_000,
  /** What one reading answers with, in characters. */
  readChars: 20_000,
  /** A page kept open for someone who was asked to help. */
  holdForHelpMs: 30 * 60_000,
  logShown: 200,
} as const

type Help = { readonly why: 'login' | 'captcha' | 'other'; readonly message: string; readonly at: number }
export type ApprovalKind = 'pay' | 'send' | 'publish' | 'delete' | 'other'
type ApprovalState = 'waiting' | 'approved' | 'rejected' | 'taken' | 'used' | 'expired'
/**
 * What the person is asked. `what`, and a press's `kind`, `target` and `amount`, are the agent's words; the rest
 * the platform saw itself. Only an approved press is ever spent.
 */
type Question =
  | {
      readonly type: 'press'
      readonly what: string
      readonly kind: ApprovalKind
      readonly target: string | null
      readonly amount: string | null
      readonly seen: Inspected
    }
  /** To fill in what an item of the password manager hides, on a site new to it. */
  | { readonly type: 'fill'; readonly what: string; readonly site: SiteQuestion }
  /** To read what this website answers the tab, until the tab is closed. */
  | { readonly type: 'contents'; readonly what: string; readonly origin: string }
type Approval = {
  readonly id: string
  readonly tab: TabId
  readonly question: Question
  readonly at: number
  state: ApprovalState
}
export type DownloadNote = { readonly name: string; readonly fileId: string | null; readonly problem: string | null }

type Lane = {
  readonly agentId: AgentId
  turn: number
  running: number
  lastAt: number
  help: Help | null
  readonly approvals: Map<string, Approval>
  /** The websites whose answers the person agreed to let the agent read, by tab. Here and nowhere else. */
  readonly readable: Map<TabId, Set<string>>
  /** Downloads since the agent's last answer. */
  downloads: DownloadNote[]
  /** The token the agent last came with: a download that ends later is filed in its name. */
  grantee: Grantee | null
}
/** One person's browser in one project. */
type Desk = {
  readonly key: ProfileKey
  readonly userId: UserId
  readonly projectId: ProjectId
  running: boolean
  tabs: readonly TabInfo[]
  /** The program that is there now said these are the tabs. One that went away takes some with it that nobody closed. */
  current: boolean
  readonly lanes: Map<AgentId, Lane>
  readonly viewers: Set<Viewer>
  readonly wakers: Set<() => void>
  /** The login the person last used here, for what they download themselves. */
  grantee: Grantee | null
  /** Downloads that were turned down when they began, until nothing more can be said of them. */
  readonly refused: Set<string>
}

type DeskApproval = {
  readonly id: string
  readonly tab: TabId
  readonly what: string
  readonly expiresAt: string
} & (
  | {
      readonly type: 'press'
      readonly kind: ApprovalKind
      readonly target: string | null
      readonly amount: string | null
      /** The button's own text and the site it is on, read by the platform. */
      readonly button: string
      readonly host: string | null
    }
  /** From now on, to fill in these fields of an item there. */
  | {
      readonly type: 'fill'
      readonly site: { readonly name: string; readonly origin: string; readonly hidden: readonly string[] }
    }
  | { readonly type: 'contents'; readonly origin: string }
)
export type DeskState = {
  readonly ready: boolean
  /** Why not, in words for the person. */
  readonly problem: string | null
  readonly why: NotReady | null
  readonly running: boolean
  /** `lane` is the agent whose tab it is; null for the person's own. */
  readonly tabs: readonly (Omit<TabInfo, 'lane' | 'app'> & {
    readonly lane: AgentId | null
    /** The agent tries out a page it wrote, and is who the page takes the visitor for. */
    readonly app: AppTabInfo | null
  })[]
  /** The person's agents in this project. `state` null: not allowed to use the browser. */
  readonly agents: readonly {
    readonly agentId: AgentId
    readonly name: string
    readonly image?: string
    readonly state: BrowserState | null
    readonly acting: boolean
    readonly help: { readonly why: Help['why']; readonly message: string } | null
    readonly approvals: readonly DeskApproval[]
  }[]
  readonly log: ReturnType<AinaDb['browserLog']>
}
export type LiveMessage =
  | { readonly type: 'state'; readonly state: DeskState }
  | { readonly type: 'point'; readonly tab: TabId; readonly x: number; readonly y: number }
  | {
      readonly type: 'dialog'
      readonly tab: TabId
      readonly kind: 'alert' | 'confirm' | 'prompt'
      readonly message: string
      readonly preset: string
    }
  | { readonly type: 'chooser'; readonly tab: TabId; readonly multiple: boolean }
  /** What a menu for the place offers. null: nothing to show, the page may have its own. */
  | { readonly type: 'menu'; readonly ask: number; readonly spot: Spot | null }
  | ({ readonly type: 'found'; readonly ask: number } & Found)
  /** What the pointer is over. */
  | ({ readonly type: 'under'; readonly tab: TabId } & Under)
  | { readonly type: 'copied'; readonly ask: number; readonly text: string }
  /** null: no browser to ask, or not the person's to do right now. */
  | { readonly type: 'devtools'; readonly ask: number; readonly answer: DevtoolsAnswer | null }
  /** The developer tools have something new: time to ask for it. */
  | { readonly type: 'devtools_new'; readonly tab: TabId }
  /** How the pictures of the tab are made now. `own`: it is this screen that cannot keep up. */
  | { readonly type: 'pace'; readonly tab: TabId; readonly light: boolean; readonly own: boolean }
export type FrameHead = {
  readonly tab: TabId
  readonly width: number
  readonly height: number
  /** Which one it is. They can overtake each other on their way: an older one is not shown after a newer. */
  readonly n: number
  readonly dots: Dots
  /**
   * The picture is H.264, and `next` needs every one with as many `dots` before it since a `key`. Left out:
   * a JPEG.
   */
  readonly film?: 'key' | 'next'
}
export type LiveSink = {
  tell(message: LiveMessage): void
  show(head: FrameHead, picture: Uint8Array): void
  /** The person may not watch any more. */
  end(why: HangUp): void
}
export type LiveCommand =
  /** `film`: this screen can show H.264. */
  | {
      readonly type: 'watch'
      readonly tab: TabId | null
      readonly film?: boolean | undefined
      readonly pace?: PaceChoice | undefined
    }
  | { readonly type: 'pace'; readonly choice: PaceChoice }
  /** `n`: of the picture. A page from before it was said leaves it out. */
  | { readonly type: 'drawn'; readonly n?: number | undefined }
  /** The screen gave H.264 up: nothing came out of its decoder in time, or the decoder failed. */
  | { readonly type: 'film_over'; readonly why: 'stuck' | 'failed' }
  | { readonly type: 'input'; readonly input: HumanInput }
  | {
      readonly type: 'menu'
      readonly ask: number
      readonly at: { readonly x: number; readonly y: number } | null
      readonly modifiers: number
      readonly word: boolean
    }
  | { readonly type: 'copy'; readonly ask: number }
  | { readonly type: 'find'; readonly ask: number; readonly text: string; readonly step: FindStep }
  | { readonly type: 'zoom'; readonly zoom: number }
  | { readonly type: 'resize'; readonly size: PageSize | null }
  | { readonly type: 'dialog'; readonly accept: boolean; readonly text: string }
  | { readonly type: 'devtools'; readonly ask: number; readonly tab: TabId; readonly want: DevtoolsWant }

type Viewer = {
  readonly sink: LiveSink
  readonly grantee: Grantee
  tab: TabId | null
  /** Tabs whose developer tools are open, also while another one is in front. */
  readonly tools: Set<TabId>
  /** What its films are known by in the browser program, with the dots of their pictures. */
  readonly id: string
  readonly films: Map<string, { ready: boolean; usedAt: number }>
  /** How many pictures it has been given. */
  given: number
  /** Pictures go as H.264. Once one cannot be made they are JPEGs, until the screen asks for a tab again. */
  film: boolean
  /** The pictures on their way to the screen, the oldest first, and how many of a film may be. */
  drawing: OnItsWay[]
  ahead: Ahead
  /** The last picture was shown soon after the page drew it. */
  quick: boolean
  /** The newest one that finds no room waits here, older ones are dropped. */
  next: Arrived | null
  /** What the person picked for this screen, and what is measured of it. */
  choice: PaceChoice
  pace: Pace
}
/** A picture as the browser program sent it. */
type Arrived = {
  readonly of: Omit<FrameHead, 'n' | 'film'>
  readonly jpeg: Uint8Array
  /** When the page drew it. */
  readonly drawn: number
  /** Says how well the screen keeps up. Not so a sharp one of a tab whose pictures are light: it is far larger. */
  readonly counts: boolean
}
type OnItsWay = {
  readonly n: number
  readonly drawn: number
  readonly counts: boolean
  /** When it was given to become part of a film. null: it goes as a JPEG. */
  filmed: number | null
}
/** Whether this screen wants lighter pictures. */
const wantsLight = (v: Viewer) => (v.choice === 'auto' ? v.pace.light : v.choice === 'light')

export type BrowserDeps = {
  /** Told of what waits for a person (core/push.ts). */
  tell: Tell
  /** Moves with every change of a project's content. */
  readonly clockOf: (projectId: ProjectId) => number
  readonly aina: AinaDb
  readonly gate: Gate
  readonly faces: FaceBook
  readonly files: Files
  readonly apps: AppTabDeps['apps']
  /** A page's own address, answered as the agent whose tab it is. */
  readonly tryOut: AppTabDeps['tryOut']
  readonly reaches: AppTabDeps['reaches']
  readonly resume: (grantee: Grantee) => Session | null
  readonly finishUpload: FinishUpload
  /** The password manager, as far as pages go. Asked for late: it is made after this. */
  readonly secrets: () => Secrets['onPages']
  /** Holds one folder per person. */
  readonly users: string
  /** Why there is no browser here, or how to reach it. */
  readonly connect: (onEvent: (e: BrowserEvent, body: Buffer) => void, onClose: () => void) => Link | NotReady
  readonly settle: AppTabDeps['settle']
  /** Whether an admin wants it offered, and what else they set: asked again at `settingsChanged`. */
  readonly on: () => boolean
  readonly told: () => Told
  readonly log: (message: string) => void
  readonly sweepMs?: number | undefined
}
export type NotReady = keyof typeof text.browser.notReady

/** What a card on the project's page shows of the caller's own browser. */
export type BrowserPreview =
  | { readonly unchanged: true; readonly mark: string }
  | {
      readonly unchanged: false
      readonly mark: string
      /** A data address. null: they were never shown one, or its tab is closed. */
      readonly picture: string | null
      readonly tabs: readonly { readonly title: string; readonly icon: string | null }[]
    }
const noPreview: BrowserPreview = { unchanged: false, mark: '', picture: null, tabs: [] }
const previewTabs = 4

const hostOf = (url: string): string | null => (URL.canParse(url) ? new URL(url).host || null : null)

/** Parts of an address that let anyone who has them in: kept from the agent and from the record. */
const secretParam = /token|secret|pass|pwd|auth|session|sid|sig|code|key|otp|ticket|credential/i
export function shownUrl(url: string): string {
  if (!URL.canParse(url)) return ''
  const u = new URL(url)
  u.username = ''
  u.password = ''
  for (const name of [...u.searchParams.keys()]) if (secretParam.test(name)) u.searchParams.set(name, '***')
  if (/[=&]/.test(u.hash) && secretParam.test(u.hash)) u.hash = ''
  return u.href
}

/** After this long the browser program may have ended one, a little later. */
const filmRestsMs = 4 * 60_000
/** A JPEG is large: a second one leaves before the first is shown only where they arrive quickly. */
const jpegsAhead = (quick: boolean) => (quick ? 2 : 1)

/** Something is still to come of it. A yes to filling in or to reading has had its effect, and that is all. */
const isWaiting = (a: Approval) => a.state === 'waiting' || (a.state === 'approved' && a.question.type === 'press')

/** What the record says of a question: what it names, and where. */
const recordOf = (q: Question) => {
  if (q.type === 'press') return { label: q.seen.label, host: hostOf(q.seen.url) }
  if (q.type === 'fill') return { label: q.site.name, host: hostOf(q.site.origin) }
  return { label: null, host: hostOf(q.origin) }
}
const logKinds = {
  press: { asked: 'asked', approved: 'approved', rejected: 'rejected' },
  fill: { asked: 'asked', approved: 'site_agreed', rejected: 'rejected' },
  contents: { asked: 'contents_asked', approved: 'contents_agreed', rejected: 'contents_rejected' },
} as const

export function createBrowser(deps: BrowserDeps) {
  const { aina, gate } = deps
  const desks = new Map<ProfileKey, Desk>()
  /**
   * Who works the agent's tabs here, or null when it may not use the browser: its person turned that off,
   * or the agent may not change this project any more. Asked before every step of its work, so either ends
   * what it is doing; the sweep then closes its tabs.
   */
  const browsing = (agentId: AgentId, projectId: ProjectId): BrowserState | null => {
    const agent = aina.agent(agentId)
    return agent?.canBrowse && gate.holds(anyToken(agent), projectId, 'use')
      ? aina.browserState(agentId, projectId)
      : null
  }

  const appTabs = createAppTabs({ ...deps, browsing })
  const appPreviews = createAppPreviews({
    ...deps,
    /** Why there is no browser to take a picture with, asked each time. */
    ready: async () => (await check()) === null,
    link: () => link,
  })
  /** The last picture each person was shown of their own browser, by profile. */
  const shots = createKept<{ readonly tab: TabId; readonly jpeg: Buffer; readonly n: number }>(
    { each: 2 * 1024 * 1024, all: 48 * 1024 * 1024 },
    (s) => s.jpeg.length,
  )
  let shown = 0
  const reached = deps.connect(
    (e, body) => onEvent(e, body),
    () => {
      appTabs.forgetAll()
      for (const desk of desks.values()) {
        desk.current = false
        // A program started anew may count tabs from the beginning.
        for (const lane of desk.lanes.values()) stopReading(lane)
      }
    },
  )
  const link = typeof reached === 'string' ? null : reached
  let why: NotReady | null = typeof reached === 'string' ? reached : null
  let graphics: GraphicsReport | null = null
  let given: GivenSettings | null = null

  /** Whether a browser can run: asked again when the program went away, and at most every few seconds while the answer is no. */
  let asked = 0
  async function check(): Promise<NotReady | null> {
    if (!link || why === 'off') return why
    if (why === null && graphics && link.connected) return null
    if (why !== null && Date.now() - asked < 5_000) return why
    asked = Date.now()
    try {
      const { value } = await link.ask('hello', {})
      if (isOff()) return why
      graphics = value.graphics
      given = value.given
      why = value.version ? value.problem : 'no_chromium'
    } catch {
      if (!isOff()) why = 'no_program'
    }
    return why
  }
  const isOff = () => why === 'off'
  if (link && !deps.on()) {
    link.rest()
    why = 'off'
  }

  /** Switched off, every browser closes as when it sleeps: tabs and logins are there again once it is on. */
  async function settingsChanged() {
    if (!link) return
    if (!deps.on()) {
      if (isOff()) return
      why = 'off'
      graphics = null
      shots.clear()
      appPreviews.clear()
      link.rest()
      for (const desk of desks.values()) {
        desk.running = false
        changed(desk)
      }
      return
    }
    if (isOff()) {
      why = null
      link.wake()
      await check()
      for (const desk of desks.values()) {
        if (desk.viewers.size) await loadTabs(desk)
        changed(desk)
      }
    } else if (link.connected) {
      await quietly(link.ask('configure', deps.told()))
      // Also whether it can still offer anything: told an address it cannot read, it does not.
      const before = why
      graphics = null
      asked = 0
      if ((await check()) !== before) for (const desk of desks.values()) changed(desk)
    }
  }

  const running = () => [...desks.values()].filter((d) => d.running).length
  const deskOf = (userId: UserId, projectId: ProjectId): Desk => {
    const key = `${userId}/${projectId}`
    let desk = desks.get(key)
    if (!desk) {
      desk = {
        key,
        userId,
        projectId,
        running: false,
        tabs: [],
        current: false,
        lanes: new Map(),
        viewers: new Set(),
        wakers: new Set(),
        grantee: null,
        refused: new Set(),
      }
      desks.set(key, desk)
    }
    return desk
  }
  /** What the person agreed to let be read, and what they are still asked of that, ends for every tab not kept. */
  function stopReading(lane: Lane, kept: ReadonlySet<TabId> = new Set()) {
    for (const tab of lane.readable.keys()) if (!kept.has(tab)) lane.readable.delete(tab)
    for (const a of lane.approvals.values()) {
      if (a.question.type === 'contents' && a.state === 'waiting' && !kept.has(a.tab)) a.state = 'expired'
    }
  }

  const laneOf = (desk: Desk, agentId: AgentId): Lane => {
    let lane = desk.lanes.get(agentId)
    if (!lane) {
      lane = {
        agentId,
        turn: 0,
        running: 0,
        lastAt: 0,
        help: null,
        approvals: new Map(),
        readable: new Map(),
        downloads: [],
        grantee: null,
      }
      desk.lanes.set(agentId, lane)
    }
    return lane
  }

  const note = (
    desk: Desk,
    agent: AgentId | null,
    kind: BrowserLogKind,
    more: Partial<BrowserLogEntry> = {},
    again = false,
  ) => {
    const entry = { kind, label: null, host: null, reason: null, ...more }
    // Said of a page that was still loading when its project was deleted.
    if (aina.project(desk.projectId)) aina.addBrowserLog(desk.userId, desk.projectId, agent, entry, again)
    changed(desk)
  }

  /** Every request to the program, with its failures in words an agent or a person can act on. */
  async function ask<N extends RequestName>(name: N, input: Requests[N]['in'], body?: Uint8Array): Promise<Answer<N>> {
    if (!link || isOff()) return fail.notAllowed(text.browser.notReady[why ?? 'absent'])
    try {
      return await link.ask(name, input, body)
    } catch (e) {
      if (!(e instanceof ProgramFailure)) throw e
      if (e.code === 'no_chromium' || isGone(e)) graphics = null
      const said = text.browser.failures[e.code as FailureCode]
      return fail.notAllowed(typeof said === 'function' ? said(e.detail) : said)
    }
  }

  // ——— What the person sees ———

  const state = (desk: Desk): DeskState => {
    const now = Date.now()
    const { image } = deps.faces.seenBy(desk.userId)
    const agents = aina.agentsOf(desk.userId).flatMap((agent) => {
      const state = browsing(agent.id, desk.projectId)
      if (state === null) return []
      const lane = desk.lanes.get(agent.id)
      return [
        {
          agentId: agent.id,
          name: agent.name,
          ...image(agent.id),
          state,
          acting: lane !== undefined && isActing(lane, now),
          help: lane?.help ? { why: lane.help.why, message: lane.help.message } : null,
          approvals: [...(lane?.approvals.values() ?? [])]
            .filter((a) => a.state === 'waiting' && !expired(a))
            .map(deskApproval),
        },
      ]
    })
    return {
      ready: why === null,
      problem: why === null ? null : text.browser.notReady[why],
      why,
      running: desk.running,
      tabs: desk.tabs.map((t) => ({
        ...t,
        lane: t.lane === 'owner' ? null : (t.lane as AgentId),
        app: appTabs.info(t.app),
      })),
      agents,
      log: aina.browserLog(desk.userId, desk.projectId, browserPolicy.logShown),
    }
  }

  function deskApproval({ id, tab, at, question: q }: Approval): DeskApproval {
    const about = { id, tab, what: q.what, expiresAt: new Date(at + browserPolicy.approvalMs).toISOString() }
    if (q.type === 'contents') return { ...about, type: q.type, origin: q.origin }
    if (q.type === 'fill') {
      const { name, origin, hidden } = q.site
      return { ...about, type: q.type, site: { name, origin, hidden } }
    }
    const { kind, target, amount, seen } = q
    return { ...about, type: q.type, kind, target, amount, button: seen.label, host: hostOf(seen.url) }
  }

  const isActing = (lane: Lane, now: number) => lane.running > 0 || now - lane.lastAt < browserPolicy.actingMs
  const expired = (a: Approval) => Date.now() - a.at > browserPolicy.approvalMs

  const telling = new Set<Desk>()
  /** Tells everyone watching, and wakes agents that wait for the person. Many changes at once are one message. */
  function changed(desk: Desk) {
    for (const wake of [...desk.wakers]) wake()
    if (telling.has(desk) || desk.viewers.size === 0) return
    telling.add(desk)
    setTimeout(() => {
      telling.delete(desk)
      if (desk.viewers.size === 0) return
      const now = state(desk)
      for (const v of desk.viewers) v.sink.tell({ type: 'state', state: now })
    }, 60)
  }

  function onEvent(e: BrowserEvent, body: Buffer) {
    if (e.event === 'shot_request') return void appPreviews.asked(e.value, body)
    const desk = desks.get(e.value.profile)
    if (!desk) return
    switch (e.event) {
      case 'tabs':
        return hearTabs(desk, e.value)
      case 'app_request':
        return void answerApp(desk, e.value, body)
      case 'site_request':
        return void answerSite(desk, e.value)
      case 'frame': {
        const drawn = performance.now() - e.value.age
        // A browser program from before there were two sizes does not say.
        const dots = e.value.dots === 2 ? 2 : 1
        // Only tabs someone watches send pictures.
        // Copied: what came from the program may be a view of a much larger piece.
        if (desk.viewers.size) shots.put(desk.key, { tab: e.value.tab, jpeg: Buffer.from(body), n: ++shown })
        const { tab, width, height } = e.value
        const counts = dots === 1 || !lightFor(desk, tab)
        for (const v of desk.viewers) {
          if (v.tab === tab) show(v, { of: { tab, width, height, dots }, jpeg: body, drawn, counts })
        }
        return
      }
      case 'devtools':
        for (const v of desk.viewers) {
          if (v.tools.has(e.value.tab)) v.sink.tell({ type: 'devtools_new', tab: e.value.tab })
        }
        return
      case 'point':
        for (const v of desk.viewers) if (v.tab === e.value.tab) v.sink.tell({ ...e.value, type: 'point' })
        return
      case 'under':
        for (const v of desk.viewers) if (v.tab === e.value.tab) v.sink.tell({ ...e.value, type: 'under' })
        return
      case 'dialog':
        for (const v of desk.viewers) if (v.tab === e.value.tab) v.sink.tell({ ...e.value, type: 'dialog' })
        return
      case 'chooser':
        for (const v of desk.viewers) if (v.tab === e.value.tab) v.sink.tell({ ...e.value, type: 'chooser' })
        return
      case 'download':
        return onDownload(desk, e.value)
      case 'stopped':
        if (e.value.why !== 'idle') note(desk, null, e.value.why)
        return
    }
  }

  const agentsWithTabs = (desk: Desk) =>
    new Set(desk.tabs.flatMap((t) => (t.lane === 'owner' ? [] : [t.lane as AgentId])))

  function hearTabs(desk: Desk, now: { readonly running: boolean; readonly tabs: readonly TabInfo[] }) {
    const before = desk.current ? agentsWithTabs(desk) : []
    desk.running = now.running
    desk.tabs = now.tabs
    desk.current = true
    const open = new Set(now.tabs.map((t) => t.id))
    for (const lane of desk.lanes.values()) stopReading(lane, open)
    // A picture of a tab that is closed is not shown again.
    const shot = shots.get(desk.key)
    if (shot && !now.tabs.some((t) => t.id === shot.tab)) shots.drop(desk.key)
    appTabs.listed(desk.key, new Set(now.tabs.flatMap((t) => t.app ?? [])), now.running)
    changed(desk)
    const left = agentsWithTabs(desk)
    for (const agentId of before) if (!left.has(agentId)) void quietly(lastTabClosed(desk, agentId))
  }

  async function answerApp(desk: Desk, { app, ask: id, request }: Events['app_request'], body: Buffer) {
    const answer = await appTabs.answer(desk.key, app, request, body).catch((e: unknown) => {
      deps.log(`browser app: ${e instanceof Error ? e.message : String(e)}`)
      return null
    })
    const head = answer?.head ?? null
    await quietly(link?.ask('app_answer', { profile: desk.key, ask: id, head }, answer?.body))
  }

  async function answerSite(desk: Desk, { app, ask: id, wish }: Events['site_request']) {
    let may = false
    try {
      may = appTabs.maySend(desk.key, app, wish)
    } catch (e) {
      deps.log(`browser app: ${e instanceof Error ? e.message : String(e)}`)
    }
    await quietly(link?.ask('site_answer', { profile: desk.key, ask: id, may }))
  }

  function show(v: Viewer, picture: Arrived) {
    if (v.drawing.length >= (v.film ? v.ahead.many : jpegsAhead(v.quick))) {
      if (v.next?.counts) v.pace = pictureDropped(v.pace)
      v.next = picture
      return
    }
    const { of, jpeg, drawn, counts } = picture
    const head = { ...of, n: ++v.given }
    const way: OnItsWay = { n: head.n, drawn, counts, filmed: null }
    v.drawing.push(way)
    if (v.film) void showFilm(v, head, jpeg, way)
    else v.sink.show(head, jpeg)
  }
  /**
   * What became part of a film is sent whatever happened since: the next one builds on it. A card takes its time
   * to begin one, and nobody waits for that: until then the JPEGs are shown, and the film's first picture comes
   * after them, too old to be shown but there for the next.
   */
  async function showFilm(v: Viewer, head: FrameHead, jpeg: Uint8Array, way: OnItsWay) {
    const viewer = `${v.id}/${head.dots}`
    const now = performance.now()
    let film = v.films.get(viewer)
    const begins = !film || now - film.usedAt > filmRestsMs
    if (!film || begins) {
      film = { ready: false, usedAt: now }
      v.films.set(viewer, film)
    }
    const early = !film.ready
    if (early) v.sink.show(head, jpeg)
    if (early && !begins) return
    film.usedAt = now
    if (!early) way.filmed = now
    const made = await link?.ask('film', { viewer }, jpeg).catch(() => null)
    if (made && made.value.key !== null) {
      film.ready = true
      if (early) v.drawing.push({ ...way, filmed: now })
      return v.sink.show({ ...head, film: made.value.key ? 'key' : 'next' }, made.body)
    }
    v.film = false
    endFilms(v)
    if (!early) v.sink.show(head, jpeg)
  }
  function endFilms(v: Viewer) {
    for (const viewer of v.films.keys()) void quietly(link?.ask('film_end', { viewer }))
    v.films.clear()
  }

  // ——— Keeping up ———

  /**
   * One stream of pictures is made of a tab, whoever watches it, so it is as light as the screen that needs it
   * most wants it: none of them falls behind for another's sake. All of them are the same person's.
   */
  const lightFor = (desk: Desk, tab: TabId) => [...desk.viewers].some((v) => v.tab === tab && wantsLight(v))

  /** After anything that may have changed what the screens on a tab want: the program and all of them hear it. */
  function paced(desk: Desk, tab: TabId) {
    const light = lightFor(desk, tab)
    void quietly(link?.ask('pace', { profile: desk.key, tab, light }))
    const now = performance.now()
    const every = everyMs[light ? 'light' : 'sharp']
    for (const v of desk.viewers) {
      if (v.tab !== tab) continue
      v.pace = restarted(v.pace, now)
      if (v.ahead.everyMs !== every) v.ahead = newAhead(every, now)
      v.sink.tell({ type: 'pace', tab, light, own: wantsLight(v) })
    }
  }

  function judge() {
    // Not the time of day, which a server may set back.
    const now = performance.now()
    for (const desk of desks.values()) {
      for (const v of desk.viewers) {
        if (v.tab === null) continue
        const was = wantsLight(v)
        const oldest = v.drawing.find((way) => way.counts)
        v.pace = judged(v.pace, now, oldest ? now - oldest.drawn : 0)
        if (wantsLight(v) !== was) paced(desk, v.tab)
      }
    }
  }
  const judging = setInterval(judge, 500)
  judging.unref()

  // ——— Files ———

  /**
   * A page an agent wrote saves nothing in the library while the agent may not act either, and a preview
   * never does. Asked when a download begins and when it ends.
   */
  function whyNoDownload(desk: Desk, d: Events['download']): string | null {
    if (d.app === null) return null
    const about = appTabs.info(d.app)
    const now = about && browsing(d.lane as AgentId, desk.projectId)
    if (!about || now !== 'on') return text.browser.downloadNotNow
    return about.preview ? text.browser.downloadPreview : null
  }

  /** What becomes of it is written down for the person whose browser it is, in their language. */
  const onDownload = (desk: Desk, d: Events['download']) =>
    inLanguage(aina.user(desk.userId)?.language ?? serverLanguage(), () => keepDownload(desk, d))

  function keepDownload(desk: Desk, d: Events['download']) {
    const agentId = d.lane === 'owner' ? null : (d.lane as AgentId)
    const lane = agentId && desk.lanes.get(agentId)
    const host = hostOf(desk.tabs.find((t) => t.id === d.tab)?.url ?? '')
    const drop = async () => {
      await quietly(link?.ask('drop_file', { profile: desk.key, id: d.id }))
      desk.refused.delete(d.id)
    }
    const done = (fileId: string | null, problem: string | null) => {
      if (lane) lane.downloads.push({ name: d.name, fileId, problem })
      // One that keeps failing is one line, or a page could push everything else out of the record.
      const kind = problem ? 'download_failed' : 'download'
      note(desk, agentId, kind, { label: d.name, host, reason: problem }, problem !== null)
      void drop()
    }
    if (d.state !== 'started' && desk.refused.has(d.id)) return
    if (agentId && browsing(agentId, desk.projectId) === null) return void drop()
    const why = whyNoDownload(desk, d)
    if (why !== null) {
      if (d.state === 'started') desk.refused.add(d.id)
      // Its name is the page's to choose: out of what the person is typing right now, for one.
      if (agentId && browsing(agentId, desk.projectId) !== 'human') return done(null, why)
      return void drop()
    }
    if (d.state === 'started') return
    if (d.state === 'too_big') return done(null, text.browser.downloadTooBig)
    if (d.state === 'failed') return done(null, text.browser.downloadBroken)
    // Whoever is in control when it ends: the agent, or the person who took over.
    const byAgent = lane && browsing(lane.agentId, desk.projectId) !== 'human'
    const grantee = byAgent ? lane.grantee : desk.grantee
    void receive(desk, d, grantee, host)
      .then((fileId) => done(fileId, null))
      .catch((e: unknown) => done(null, reasonOf(e)))
  }

  const messageOf = (e: unknown): string | null => (e instanceof Abort ? e.error.message : null)
  const reasonOf = (e: unknown): string => {
    const said = messageOf(e)
    if (said === null) deps.log(`browser download: ${e instanceof Error ? e.message : String(e)}`)
    return said ?? text.browser.downloadBroken
  }

  /** A finished download → the project's file library, by the same steps an upload takes. */
  async function receive(desk: Desk, d: Events['download'], g: Grantee | null, host: string | null) {
    const session = g && deps.resume(g)
    const h = session && gate.open(session, desk.projectId, { mode: 'write', role: 'use' })
    if (!session || !h?.ok) return fail.notAllowed(text.browser.downloadNoOne)
    const reason = text.browser.downloadReason(host ?? '')
    let offset = 0
    return receiveFile(deps, h.value, writeMetaFor(aina, session, 'browser.download', { reason }), {
      folder: text.browser.downloadFolder,
      name: d.name,
      size: d.size,
      reason,
      async next() {
        const { body } = await ask('take_file', { profile: desk.key, id: d.id, offset })
        offset += body.length
        return body.length ? body : null
      },
    })
  }

  /** Files of the library, copied to where the browser program can hand them to a page. */
  async function handOver(h: Handle, desk: Desk, ids: readonly FileId[]) {
    const out: string[] = []
    const names: string[] = []
    for (const fileId of ids) {
      const f = deps.files.project.read(h, { fileId }, { maxBytes: Number.MAX_SAFE_INTEGER })
      let id: string | null = null
      if (f.size === 0) id = (await ask('put_file', { profile: desk.key, id, name: f.name })).value.id
      for await (const piece of f.stream()) {
        id = (await ask('put_file', { profile: desk.key, id, name: f.name }, piece)).value.id
      }
      if (id) out.push(id)
      names.push(f.name)
    }
    return { ids: out, names }
  }

  // ——— What an agent may do ———

  type Call = { readonly desk: Desk; readonly lane: Lane; readonly h: Handle }

  function callOf(h: Handle): Call {
    const actor = h.session.actor
    if (actor.kind !== 'agent') return fail.notFound()
    const desk = deskOf(actor.owner, h.project.id)
    const lane = laneOf(desk, actor.agentId)
    lane.grantee = granteeOf(h.session)
    return { desk, lane, h }
  }

  /** Refuses unless the agent may act this very moment. */
  function mayAct({ desk, lane }: Call): void {
    const now = browsing(lane.agentId, desk.projectId)
    if (now === null) fail.notFound()
    if (now === 'paused') fail.notAllowed(text.browser.rules.paused)
    if (now === 'human') fail.notAllowed(text.browser.rules.human)
  }

  /**
   * Runs one agent call. `step` sends one request to the program, each only while the lane is still in
   * the turn the call began in; and the answer is given only if it still is at the end.
   */
  async function asAgent<T>(
    call: Call,
    work: (
      step: <N extends RequestName>(name: N, input: Requests[N]['in'], body?: Uint8Array) => Promise<Answer<N>>,
    ) => Promise<T>,
  ): Promise<T> {
    const { desk, lane, h } = call
    const problem = await check()
    if (problem) fail.notAllowed(text.browser.notReady[problem])
    mayAct(call)
    if (!browserNode(h)) fail.notAllowed(text.browser.rules.noNode)
    const { turn } = lane
    const still = () => {
      mayAct(call)
      if (lane.turn !== turn) fail.notAllowed(text.browser.failures.interrupted)
    }
    lane.running++
    changed(desk)
    try {
      const value = await work(async (name, input, body) => {
        still()
        return ask(name, input, body)
      })
      still()
      return value
    } catch (e) {
      still()
      throw e
    } finally {
      lane.running--
      lane.lastAt = Date.now()
      changed(desk)
    }
  }

  const tabShape = (t: TabInfo) => ({ tab: t.id, url: shownUrl(t.url), title: t.title, size: t.size })
  type Step = Parameters<Parameters<typeof asAgent>[1]>[0]

  async function reading({ desk, lane }: Call, step: Step, tab: TabId, from: number) {
    const { value } = await step('read', {
      profile: desk.key,
      lane: lane.agentId,
      tab,
      from,
      limit: browserPolicy.readChars,
    })
    note(desk, lane.agentId, 'read', { host: hostOf(value.tab.url) }, true)
    return {
      ...tabShape(value.tab),
      notice: text.browser.outsideNotice,
      page: text.browser.outside(randomBytes(4).toString('hex'), value.text),
      next: value.next,
    }
  }

  const takeDownloads = (lane: Lane) => {
    const { downloads } = lane
    lane.downloads = []
    return downloads.length ? { downloads } : {}
  }

  /** Waits until `ready` gives something, the time is up, or the agent may not wait any more. */
  async function until<T>(desk: Desk, seconds: number, ready: () => T | null): Promise<T | null> {
    const end = Date.now() + Math.min(seconds, browserPolicy.maxWaitSeconds) * 1000
    for (;;) {
      const value = ready()
      const left = end - Date.now()
      if (value !== null || left <= 0) return value
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer)
          desk.wakers.delete(wake)
          resolve()
        }
        const timer = setTimeout(wake, left)
        desk.wakers.add(wake)
      })
    }
  }

  const agentSide = {
    open(h: Handle, input: { to: { url: string } | { app: AppWish }; tab: TabId | null; read: boolean }) {
      const call = callOf(h)
      const { desk, lane } = call
      const { agentId } = lane
      return asAgent(call, async (step) => {
        const { to } = input
        const own =
          'app' in to ? await appTabs.open(h, { profile: desk.key, agentId, grantee: lane.grantee }, to.app) : null
        const url = 'url' in to ? to.url : (own?.url ?? '')
        const host = hostOf(url)
        try {
          const { value } = await step('navigate', {
            ...{ profile: desk.key, lane: agentId, tab: input.tab, url },
            ...(own ? { app: own.app } : {}),
          })
          if (own) appTabs.opened(own.app.ticket, value.id)
          note(desk, agentId, 'open', { label: own?.title ?? null, host: hostOf(value.url) ?? host })
          return {
            ...(own ? { version: own.build.number } : {}),
            ...(own?.behind ? { warning: text.browser.behind(own.build.number) } : {}),
            ...(input.read ? await reading(call, step, value.id, 0) : tabShape(value)),
            ...takeDownloads(lane),
          }
        } catch (e) {
          if (own) await forgetUnopened(desk, own.app.ticket)
          note(desk, lane.agentId, 'refused_address', { host, reason: messageOf(e) })
          throw e
        }
      })
    },

    read(h: Handle, input: { tab: TabId; from: number }) {
      const call = callOf(h)
      return asAgent(call, async (step) => ({
        ...(await reading(call, step, input.tab, input.from)),
        ...takeDownloads(call.lane),
      }))
    },

    screenshot(h: Handle, tab: TabId) {
      const call = callOf(h)
      const { desk, lane } = call
      return asAgent(call, async (step) => {
        const { value, body } = await step('screenshot', { profile: desk.key, lane: lane.agentId, tab })
        note(desk, lane.agentId, 'screenshot', { host: hostOf(value.url) }, true)
        return { ...tabShape(value), notice: text.browser.outsideNotice, picture: new Picture('image/jpeg', body) }
      })
    },

    devtools(h: Handle, tab: TabId, want: AgentLook) {
      const call = callOf(h)
      const { desk, lane } = call
      return asAgent(call, async (step) => {
        // Asked for as it is sent, so that what has ended by now is not among them.
        const readable = [...(lane.readable.get(tab) ?? [])]
        const { value } = await step('look', { profile: desk.key, lane: lane.agentId, tab, want, readable })
        note(desk, lane.agentId, 'devtools', { host: hostOf(value.tab.url) }, true)
        const inSource = (said: string) => appTabs.places(h.session, value.tab.app, said)
        return { ...tabShape(value.tab), ...devtoolsText(value.seen, want, inSource) }
      })
    },

    closeTab(h: Handle, tab: TabId) {
      const call = callOf(h)
      return asAgent(call, async (step) => {
        const { desk, lane } = call
        await appTabs.closing({ profile: desk.key, tab, by: lane.agentId }, () =>
          step('close_tab', { profile: desk.key, lane: lane.agentId, tab }),
        )
        return { closed: tab }
      })
    },

    act(
      h: Handle,
      input: {
        tab: TabId
        action:
          | Exclude<AgentAction, { type: 'upload' | 'fill' }>
          | { type: 'upload'; ref: string; fileIds: readonly FileId[] }
          | { type: 'fill'; ref: string; secretId: SecretId; field: string }
        approvalId: string | null
        reason: string | null
        read: boolean
      },
    ) {
      const call = callOf(h)
      const { desk, lane } = call
      return asAgent(call, async (step) => {
        const approval = input.approvalId === null ? null : lane.approvals.get(input.approvalId)
        if (
          approval === undefined ||
          (approval &&
            (approval.question.type !== 'press' ||
              approval.state !== 'approved' ||
              approval.tab !== input.tab ||
              expired(approval)))
        ) {
          return fail.notAllowed(text.browser.rules.badApproval)
        }
        const press = approval?.question.type === 'press' ? approval.question.seen : null
        let action: AgentAction
        let files: string | null = null
        let filling: Filling | null = null
        if (input.action.type === 'upload') {
          const given = await handOver(h, desk, input.action.fileIds)
          files = text.joins.list(given.names)
          action = { type: 'upload', ref: input.action.ref, files: given.ids }
        } else if (input.action.type === 'fill') {
          const { ref, secretId, field } = input.action
          const { value: seen } = await step('inspect', {
            ...{ profile: desk.key, lane: lane.agentId, tab: input.tab, ref },
          })
          // Opened only here, for the one request that follows. The program looks at the site again as it fills it in.
          filling = deps.secrets().filling(h.session, { secretId, field, origin: seen.origin })
          const { value: text, kind } = filling.field
          action = { type: 'fill', ref, text, hidden: kind === 'hidden', origin: filling.origin }
        } else action = input.action
        // Spent before it is used: whatever happens next, the same approval never presses twice.
        if (approval) approval.state = 'used'
        const pass = press && { ref: press.ref, fingerprint: press.fingerprint }
        const used = (result: string) => filling && deps.secrets().filled(h.session, filling, result)
        const about = { profile: desk.key, lane: lane.agentId, tab: input.tab, action, pass }
        const { value } = await step('act', about).catch((e: unknown) => {
          used('failed')
          throw e
        })
        used('ok')
        if (value.blocked) {
          const { label, ref, url } = value.blocked
          note(desk, lane.agentId, 'held', { label, host: hostOf(url), reason: input.reason })
          return fail.notAllowed(text.browser.rules.held(label, ref))
        }
        const kind = action.type === 'click_at' ? 'click' : action.type
        const filled = filling && text.joins.labelled(filling.row.name, filling.field.name)
        const label = files ?? filled ?? (value.label || null)
        note(desk, lane.agentId, kind, { label, host: hostOf(value.tab.url), reason: input.reason }, kind === 'scroll')
        return {
          ...(input.read ? await reading(call, step, input.tab, 0) : tabShape(value.tab)),
          ...(value.differs ? { typed: text.browser.typedDiffers } : {}),
          ...(value.dialog ? { dialog: text.browser.dialog(value.dialog.message, value.dialog.accepted) } : {}),
          ...(value.newErrors ? { console: text.browser.devtools.newErrors(value.newErrors) } : {}),
          ...(value.newTabs.length ? { newTabs: value.newTabs.map(tabShape) } : {}),
          ...takeDownloads(lane),
        }
      })
    },

    async requestHelp(h: Handle, input: { why: Help['why']; message: string; waitSeconds: number }) {
      const call = callOf(h)
      const { desk, lane } = call
      const now = browsing(lane.agentId, desk.projectId)
      if (now === null) return fail.notFound()
      if (now === 'paused') return fail.notAllowed(text.browser.rules.paused)
      if (now === 'on' && !lane.help) {
        const help = { why: input.why, message: input.message, at: Date.now() }
        lane.help = help
        note(desk, lane.agentId, 'help', { label: input.message })
        deps.tell({
          ...{ what: 'help', ...forPerson(call), agentId: lane.agentId, id: `${lane.agentId}:${help.at}` },
          holds: () => lane.help === help && browsing(lane.agentId, desk.projectId) === 'on',
        })
      }
      // Given back, or waved off: either way the agent goes on.
      const answered = await until(desk, input.waitSeconds, () => {
        const s = browsing(lane.agentId, desk.projectId) ?? fail.notFound()
        return s !== 'human' && lane.help === null ? s : null
      })
      return {
        state:
          answered === null ? ('waiting' as const) : answered === 'on' ? ('returned' as const) : ('paused' as const),
      }
    },

    async requestApproval(
      h: Handle,
      input:
        | { approvalId: string; waitSeconds: number }
        | {
            approvalId: null
            tab: TabId
            ref: string
            kind: ApprovalKind
            what: string
            target: string | null
            amount: string | null
            waitSeconds: number
          },
    ) {
      const call = callOf(h)
      const { desk, lane } = call
      let approval: Approval
      if (input.approvalId !== null)
        approval = lane.approvals.get(input.approvalId) ?? fail.notAllowed(text.browser.rules.badApproval)
      else {
        const { tab, ref, kind, what, target, amount } = input
        const made = await putTo(call, tab, async (step) => {
          const seen = await inspected(call, step, tab, ref)
          return { type: 'press', kind, what, target, amount, seen }
        })
        approval = made ?? fail.notAllowed(text.browser.rules.badApproval)
      }
      return decided(desk, approval, input.waitSeconds)
    },

    /** Asks the person whether what an item hides may be filled in on the site this field is on. */
    async requestSite(
      h: Handle,
      input: { secretId: SecretId; tab: TabId; ref: string; what: string | null; waitSeconds: number },
    ) {
      const call = callOf(h)
      const { secretId, tab, ref, what } = input
      const approval = await putTo(call, tab, async (step) => {
        const { origin } = await inspected(call, step, tab, ref)
        const site = deps.secrets().question(h.session, { secretId, origin })
        return site === 'agreed' ? null : { type: 'fill', what: what ?? '', site }
      })
      return approval ? decided(call.desk, approval, input.waitSeconds) : { state: 'approved' as const }
    },

    /**
     * Asks the person whether the agent may read what a website answers in this tab. Which website is taken from
     * the browser's own record of the request, never from what the agent says.
     */
    async requestContents(h: Handle, input: { tab: TabId; request: number; what: string | null; waitSeconds: number }) {
      const call = callOf(h)
      const { desk, lane } = call
      const { tab, request, what } = input
      const approval = await putTo(call, tab, async (step) => {
        const want: AgentLook = { show: 'request', request, level: 'info', contains: '', since: null, waitMs: 0 }
        const about = { profile: desk.key, lane: lane.agentId, tab, want, readable: [] }
        const { requests, origin, contents } = (await step('look', about)).value.seen
        // One made while the person was in control is answered as one that never was.
        if (!requests.length) return fail.notAllowed(text.browser.rules.noRequest)
        if (contents?.of === 'app' || (origin !== null && lane.readable.get(tab)?.has(origin))) return null
        if (origin === null) return fail.notAllowed(text.browser.rules.noWebsite)
        return { type: 'contents', what: what ?? '', origin }
      })
      return approval ? decided(desk, approval, input.waitSeconds) : { state: 'approved' as const }
    },
  }

  const inspected = async ({ desk, lane }: Call, step: Step, tab: TabId, ref: string) =>
    (await step('inspect', { profile: desk.key, lane: lane.agentId, tab, ref })).value

  /** Puts to the person what `find` saw on the tab. null: there is nothing to ask. */
  async function putTo(
    call: Call,
    tab: TabId,
    find: (step: Step) => Promise<Question | null>,
  ): Promise<Approval | null> {
    const { desk, lane } = call
    for (const [id, a] of lane.approvals) if (!isWaiting(a) || expired(a)) lane.approvals.delete(id)
    if (lane.approvals.size >= browserPolicy.maxApprovals) {
      return fail.notAllowed(text.browser.rules.approvals(browserPolicy.maxApprovals))
    }
    return asAgent(call, async (step) => {
      const question = await find(step)
      if (!question) return null
      const id = `ap_${randomBytes(9).toString('base64url')}`
      const approval: Approval = { id, tab, question, at: Date.now(), state: 'waiting' }
      lane.approvals.set(id, approval)
      note(desk, lane.agentId, logKinds[question.type].asked, {
        ...recordOf(question),
        reason: question.what || null,
      })
      deps.tell({
        ...{ what: 'browser_ask', ...forPerson(call), tab, id, expiresAt: approval.at + browserPolicy.approvalMs },
        holds: () =>
          approval.state === 'waiting' && !expired(approval) && browsing(lane.agentId, desk.projectId) !== null,
      })
      return approval
    })
  }
  /** Whose it is, and the page of the project's browser. */
  const forPerson = ({ desk, h }: Call) => ({
    userId: desk.userId,
    projectId: desk.projectId,
    nodeId: browserNode(h)?.id ?? null,
  })

  async function decided(desk: Desk, a: Approval, waitSeconds: number) {
    await until(desk, waitSeconds, () => (a.state === 'waiting' && !expired(a) ? null : true))
    if (a.state === 'waiting' && expired(a)) a.state = 'expired'
    return { approvalId: a.id, state: a.state }
  }

  // ——— What the person may do ———

  /** The caller's own browser. Never anyone else's: no answer or request names another person's desk. */
  function mine(h: Handle): Desk {
    const { actor } = h.session
    if (actor.kind !== 'human') return fail.notFound()
    const desk = deskOf(actor.userId, h.project.id)
    desk.grantee = granteeOf(h.session)
    return desk
  }
  function ownLane(desk: Desk, agentId: AgentId): { lane: Lane; now: BrowserState } {
    const agent = aina.agent(agentId)
    const now = agent && !agent.revoked && agent.owner === desk.userId ? browsing(agentId, desk.projectId) : null
    return now ? { lane: laneOf(desk, agentId), now } : fail.notFound()
  }

  /** The new state is stored first: from then on every check refuses the agent, whatever the program does. */
  function turnTo(desk: Desk, lane: Lane, to: BrowserState): void {
    aina.setBrowserState(lane.agentId, desk.projectId, to)
    lane.turn++
    deps.settle()
    changed(desk)
  }
  const quietly = async (p: Promise<unknown> | undefined) => {
    await p?.catch(() => undefined)
  }

  async function take(desk: Desk, lane: Lane): Promise<void> {
    turnTo(desk, lane, 'human')
    // What was asked for before is the person's to do now.
    for (const a of lane.approvals.values()) if (isWaiting(a)) a.state = 'taken'
    note(desk, lane.agentId, 'taken')
    await quietly(link?.ask('interrupt', { profile: desk.key, lane: lane.agentId, human: true }))
  }

  /** First everything the person filled in is marked as theirs; only then does the agent see again. */
  async function giveBack(desk: Desk, lane: Lane, still: () => boolean = () => true): Promise<void> {
    const { turn } = lane
    await seal(desk, lane)
    if (lane.turn !== turn || browsing(lane.agentId, desk.projectId) !== 'human' || !still()) {
      fail.notAllowed(text.browser.rules.notNow)
    }
    lane.help = null
    turnTo(desk, lane, 'on')
    note(desk, lane.agentId, 'returned')
  }

  /** The button that gives a browser back is on the agent's tabs: with the last one gone, it goes back by itself. */
  async function lastTabClosed(desk: Desk, agentId: AgentId): Promise<void> {
    if (browsing(agentId, desk.projectId) !== 'human') return
    await giveBack(desk, laneOf(desk, agentId), () => !agentsWithTabs(desk).has(agentId))
  }

  const personSide = {
    appPreview: appPreviews.preview,
    /** Starts no browser and takes no new picture: what was last seen, or else what its tabs are called. */
    async preview(h: Handle, have: string | null): Promise<BrowserPreview> {
      const { actor } = h.session
      const grantee = granteeOf(h.session)
      if (actor.kind !== 'human' || !grantee) return fail.notFound()
      if (await check()) return noPreview
      const desk = deskOf(actor.userId, h.project.id)
      if (!desk.tabs.length) await loadTabs(desk)
      // Asking took time: whether they still may is asked again.
      const session = deps.resume(grantee)
      if (!session || !gate.open(session, h.project.id, { mode: 'read', role: 'view' }).ok) return fail.notFound()
      const shot = shots.get(desk.key)
      const tabs = desk.tabs
        .flatMap((t) => {
          const title = t.title || hostOf(t.url)
          return title ? [{ title, icon: t.icon }] : []
        })
        .slice(0, previewTabs)
      const mark = String(Bun.hash(JSON.stringify([shot?.n ?? null, tabs])))
      if (mark === have) return { unchanged: true, mark }
      const picture = shot && `data:image/jpeg;base64,${shot.jpeg.toString('base64')}`
      return { unchanged: false, mark, picture, tabs }
    },

    async state(h: Handle) {
      const desk = mine(h)
      const problem = await check()
      if (!problem && !desk.tabs.length) await loadTabs(desk)
      return { ...state(desk), others: othersIn(desk.projectId, desk.userId) }
    },

    async control(
      h: Handle,
      input: { agentId: AgentId; to: 'pause' | 'resume' | 'take' | 'give_back' | 'dismiss' | 'close' },
    ) {
      const desk = mine(h)
      const { lane, now } = ownLane(desk, input.agentId)
      const only = (...from: BrowserState[]) => {
        if (!from.includes(now)) fail.notAllowed(text.browser.rules.notNow)
      }
      switch (input.to) {
        case 'pause':
          only('on')
          turnTo(desk, lane, 'paused')
          note(desk, lane.agentId, 'paused')
          await quietly(link?.ask('interrupt', { profile: desk.key, lane: lane.agentId, human: false }))
          break
        case 'resume':
          only('paused')
          turnTo(desk, lane, 'on')
          note(desk, lane.agentId, 'resumed')
          break
        case 'take':
          only('on', 'paused')
          await take(desk, lane)
          break
        case 'give_back':
          only('human')
          await giveBack(desk, lane)
          break
        case 'dismiss':
          lane.help = null
          changed(desk)
          break
        case 'close':
          lane.turn++
          appTabs.forgetAgent(desk.key, lane.agentId)
          await quietly(link?.ask('close_lane', { profile: desk.key, lane: lane.agentId }))
          break
      }
      return { state: browsing(input.agentId, desk.projectId) }
    },

    async decide(h: Handle, input: { approvalId: string; decision: 'approve' | 'reject' | 'take' }) {
      const desk = mine(h)
      const lane = [...desk.lanes.values()].find((l) => l.approvals.has(input.approvalId))
      const a = lane?.approvals.get(input.approvalId)
      if (!lane || !a || a.state !== 'waiting' || expired(a)) return fail.notAllowed(text.browser.rules.notWaiting)
      ownLane(desk, lane.agentId)
      if (input.decision === 'take') await take(desk, lane)
      else {
        const yes = input.decision === 'approve'
        const { question: q, tab } = a
        // An item that changed while they were being asked is not what they were shown, so the agent asks again.
        if (yes && q.type === 'fill' && !deps.secrets().agree(desk.userId, q.site)) {
          a.state = 'expired'
          changed(desk)
          return fail.notAllowed(text.browser.rules.notWaiting)
        }
        if (yes && q.type === 'contents') lane.readable.set(tab, new Set([...(lane.readable.get(tab) ?? []), q.origin]))
        a.state = yes ? 'approved' : 'rejected'
        note(desk, lane.agentId, logKinds[q.type][a.state], recordOf(q))
      }
      return { state: a.state }
    },

    /** Answers once the tab is there. How its page does is in the tab. No address: an empty new tab. */
    async visit(h: Handle, input: { tab: TabId | null; url: string | null; beside: TabId | null }) {
      const desk = mine(h)
      const problem = await check()
      if (problem) fail.notAllowed(text.browser.notReady[problem])
      const lane = input.tab === null ? 'owner' : personTab(desk, input.tab).lane
      const { value } = await ask('visit', { profile: desk.key, lane, ...input })
      // The program tells of it a moment later, and the screen asks for it at once.
      if (!desk.tabs.some((t) => t.id === value.id)) {
        const byId = new Map([...desk.tabs, value].map((t) => [t.id, t]))
        desk.tabs = placed(desk.tabs, value).flatMap((id) => byId.get(id) ?? [])
        changed(desk)
      }
      return { tab: value.id }
    },

    /** Where a tab stands in the row is the person's to say, whoever's it is. Agents name tabs, not places. */
    async moveTab(h: Handle, tab: TabId, before: TabId | null) {
      const desk = mine(h)
      await ask('move_tab', { profile: desk.key, tab, before })
      return {}
    },

    async closeTab(h: Handle, tab: TabId) {
      const desk = mine(h)
      await appTabs.closing({ profile: desk.key, tab, by: null }, async () => {
        // Whether it was the agent's last one is seen only from what was there before.
        if (!desk.current) await loadTabs(desk)
        await ask('close_tab', { profile: desk.key, lane: null, tab })
      })
      return {}
    },

    async attach(h: Handle, input: { tab: TabId; fileIds: readonly FileId[] }) {
      const desk = mine(h)
      personTab(desk, input.tab)
      const given = await handOver(h, desk, input.fileIds)
      await ask('answer_chooser', { profile: desk.key, tab: input.tab, files: given.ids })
      return {}
    },

    /** What the person kept and where they have been are theirs: the profile is named by who asks, never by them. */
    async sites(h: Handle) {
      const { value } = await ask('sites', { profile: mine(h).key })
      return value
    },
    async setSite(h: Handle, input: { url: string; to: SiteChange }) {
      const { value } = await ask('set_site', { profile: mine(h).key, ...input })
      return value
    },
    async history(h: Handle, input: { find: string; before: number | null }) {
      const { value } = await ask('history', { profile: mine(h).key, ...input })
      return value
    },
    async suggest(h: Handle, typed: string) {
      const { value } = await ask('suggest', { profile: mine(h).key, typed })
      return value
    },
    async forgetHistory(h: Handle, url: string | null) {
      await ask('forget_history', { profile: mine(h).key, url })
      return {}
    },

    async wipe(h: Handle) {
      const desk = mine(h)
      for (const lane of desk.lanes.values()) {
        lane.turn++
        for (const a of lane.approvals.values()) if (isWaiting(a)) a.state = 'expired'
        stopReading(lane)
      }
      shots.drop(desk.key)
      await ask('wipe', { profile: desk.key })
      // One may have arrived while it closed.
      shots.drop(desk.key)
      note(desk, null, 'wiped')
      return {}
    },
  }

  /** A tab the person may work in: their own, or one of a lane they have taken over. */
  function personTab(desk: Desk, id: TabId): TabInfo {
    const t = desk.tabs.find((x) => x.id === id) ?? fail.notAllowed(text.browser.failures.no_tab(id))
    if (t.lane !== 'owner' && browsing(t.lane as AgentId, desk.projectId) !== 'human') {
      fail.notAllowed(text.browser.rules.notHuman)
    }
    return t
  }

  async function seal(desk: Desk, lane: Lane): Promise<void> {
    if (!link) return
    try {
      await link.ask('seal', { profile: desk.key, lane: lane.agentId })
    } catch (e) {
      // A browser that is gone has no filled-in fields left. Anything else: the person keeps control.
      if (!(e instanceof ProgramFailure && (e.code === 'crashed' || e.code === 'no_chromium'))) {
        fail.notAllowed(text.browser.failures.internal)
      }
    }
  }

  /**
   * After an opening that failed. An interrupted one leaves its tab for the person to see, and that is of
   * no use to anyone once its ticket is forgotten: only one whose tab is certainly not there is.
   */
  async function forgetUnopened(desk: Desk, ticket: string): Promise<void> {
    const now = await link?.ask('tabs', { profile: desk.key }).then(
      ({ value }) => value,
      (e: unknown) => (isGone(e) ? { running: false, tabs: [] } : null),
    )
    if (!now) return
    hearTabs(desk, now)
    if (!now.tabs.some((t) => t.app === ticket)) appTabs.forget(ticket)
  }

  async function loadTabs(desk: Desk): Promise<void> {
    const r = await link?.ask('tabs', { profile: desk.key }).catch(() => null)
    if (r) hearTabs(desk, r.value)
  }

  /** People other than `viewer` whose agent is working here right now. Their names and nothing else. */
  const othersIn = (projectId: ProjectId, viewer: UserId): string[] => {
    const now = Date.now()
    return [...desks.values()].flatMap((d) =>
      d.projectId === projectId && d.userId !== viewer && [...d.lanes.values()].some((l) => isActing(l, now))
        ? [aina.user(d.userId)?.name ?? '']
        : [],
    )
  }

  /** The picture of a site in the caller's own browser. null: none, or not theirs to ask for. */
  async function icon(session: Session, projectId: ProjectId, key: string): Promise<Uint8Array | null> {
    const { actor } = session
    if (actor.kind !== 'human' || !gate.open(session, projectId, { mode: 'read', role: 'view' }).ok) return null
    const { key: profile } = deskOf(actor.userId, projectId)
    const r = await link?.ask('icon', { profile, icon: key }).catch(() => null)
    return r?.body.length ? r.body : null
  }

  const account = {
    /** For the badges in the tree and the notice when an agent needs the person. */
    overview(session: Session) {
      const { actor } = session
      if (actor.kind !== 'human') return fail.notFound()
      const now = Date.now()
      const faces = deps.faces.of(session)
      return {
        /** Whether this Aina has a browser at all. One that is only out of reach for a while still counts. */
        offered: link !== null && !isOff(),
        projects: gate.readable(session).flatMap((h) => {
          const desk = desks.get(`${actor.userId}/${h.project.id}`)
          const lanes = [...(desk?.lanes.values() ?? [])]
          const acting = lanes.flatMap((l) => (isActing(l, now) ? (faces.agent(l.agentId) ?? []) : []))
          const needs = lanes.flatMap((l) => {
            const agent = faces.agent(l.agentId)
            if (!agent) return []
            const asked = [...l.approvals.values()].filter((a) => a.state === 'waiting' && !expired(a))
            return [
              ...(l.help && browsing(l.agentId, h.project.id) === 'on'
                ? [{ id: `${l.agentId}:${l.help.at}`, agent, kind: 'help' as const, message: l.help.message }]
                : []),
              ...asked.map(({ id, question: q }) => {
                const { label, host } = recordOf(q)
                const message =
                  q.type === 'press' || host === null
                    ? q.what
                    : q.type === 'fill'
                      ? text.browser.rules.askedSite(label ?? '', host)
                      : text.browser.rules.askedContents(host)
                return { id, agent, kind: 'approval' as const, message }
              }),
            ]
          })
          const others = othersIn(h.project.id, actor.userId)
          return acting.length || needs.length || others.length
            ? [
                {
                  projectId: h.project.id,
                  projectName: h.project.name,
                  nodeId: browserNode(h)?.id ?? null,
                  acting,
                  needs,
                  others,
                },
              ]
            : []
        }),
      }
    },

    /** null when it can be used. */
    notReady: check,

    async status() {
      const problem = await check()
      // Asked again each time: which card is used is known only once a browser has started.
      const now = problem || !link ? null : await link.ask('hello', {}).catch(() => null)
      if (now) {
        graphics = now.value.graphics
        given = now.value.given
      }
      return {
        ready: problem === null,
        problem: problem && text.browser.notReady[problem],
        graphics: problem ? null : graphics,
        running: running(),
        /** What the program's own environment says of its settings. null until it was reached. */
        given,
      }
    },
  }

  async function dropLane(desk: Desk, agentId: AgentId) {
    const lane = desk.lanes.get(agentId)
    if (lane) lane.turn++
    desk.lanes.delete(agentId)
    appTabs.forgetAgent(desk.key, agentId)
    changed(desk)
    await quietly(link?.ask('close_lane', { profile: desk.key, lane: agentId }))
  }

  // ——— Watching live ———

  /** null when this session may not: not a person, or no such project for them. */
  function live(session: Session, projectId: ProjectId, sink: LiveSink) {
    const { actor } = session
    const grantee = granteeOf(session)
    const allowed = (s: Session) => gate.open(s, projectId, { mode: 'read', role: 'view' }).ok
    if (actor.kind !== 'human' || !grantee || !allowed(session)) return null
    const desk = deskOf(actor.userId, projectId)
    desk.grantee = grantee
    const viewer: Viewer = {
      ...{ sink, grantee, tab: null, tools: new Set() },
      ...{ id: randomUUID(), films: new Map(), given: 0, film: false, drawing: [], quick: false, next: null },
      ...{ choice: 'auto', pace: newPace(performance.now()), ahead: newAhead(everyMs.sharp, performance.now()) },
    }
    desk.viewers.add(viewer)
    void check().then(async () => {
      if (!desk.tabs.length) await loadTabs(desk)
      changed(desk)
    })
    const watchers = (tab: TabId) => [...desk.viewers].filter((v) => v.tab === tab).length
    const closeTools = (tab: TabId) => {
      if (!viewer.tools.delete(tab) || [...desk.viewers].some((v) => v.tools.has(tab))) return
      void quietly(link?.ask('devtools', { profile: desk.key, tab, want: { kind: 'close' } }))
    }
    const leave = () => {
      const { tab } = viewer
      viewer.tab = null
      viewer.next = null
      viewer.drawing = []
      if (tab === null) return
      if (watchers(tab) === 0) void quietly(link?.ask('unwatch', { profile: desk.key, tab }))
      // It may have been what kept the others' pictures light.
      else paced(desk, tab)
    }
    const watch = async (id: TabId | null) => {
      const t = desk.tabs.find((x) => x.id === id)
      if (!t) return
      viewer.tab = t.id
      // A program started since the person took over does not know they did.
      const held = t.lane !== 'owner' && browsing(t.lane as AgentId, projectId) === 'human'
      if (held) await quietly(link?.ask('interrupt', { profile: desk.key, lane: t.lane, human: true }))
      await quietly(link?.ask('watch', { profile: desk.key, tab: t.id, light: lightFor(desk, t.id) }))
      // The others on the tab get what this one needs, and what they all want may have changed meanwhile.
      if (viewer.tab === t.id) paced(desk, t.id)
    }
    const inControl = (tab = viewer.tab) => {
      const t = desk.tabs.find((x) => x.id === tab)
      return !!t && (t.lane === 'owner' || browsing(t.lane as AgentId, projectId) === 'human')
    }
    const control = <N extends 'input' | 'resize' | 'zoom' | 'answer_dialog'>(name: N, input: Requests[N]['in']) => {
      if (inControl()) void quietly(link?.ask(name, input))
    }
    /** Always answered: the screen waits for it. */
    const lookUp = async <N extends 'menu' | 'selection' | 'find'>(name: N, input: Requests[N]['in']) =>
      (inControl() && link ? await link.ask(name, input).catch(() => null) : null)?.value ?? null
    /** Looking is for whoever may watch the tab. Running code in it is for whoever may work it. */
    const devtools = async (tab: TabId, want: DevtoolsWant): Promise<DevtoolsAnswer | null> => {
      if (want.kind === 'close') {
        closeTools(tab)
        return null
      }
      if (!desk.tabs.some((t) => t.id === tab) || (want.kind === 'run' && !inControl(tab))) return null
      if (want.kind === 'feed') viewer.tools.add(tab)
      return (await link?.ask('devtools', { profile: desk.key, tab, want }).catch(() => null))?.value ?? null
    }
    return {
      command(c: LiveCommand) {
        const { tab } = viewer
        switch (c.type) {
          case 'watch':
            // The same tab again is how a page asks for a browser that closed to come back.
            if (c.tab !== tab) leave()
            viewer.film = c.film ?? false
            if (!viewer.film) endFilms(viewer)
            viewer.choice = paceChoices.find((x) => x === c.pace) ?? 'auto'
            viewer.pace = restarted(viewer.pace, performance.now())
            viewer.ahead = newAhead(everyMs.sharp, performance.now())
            viewer.drawing = []
            viewer.quick = false
            viewer.next = null
            void watch(c.tab)
            return
          case 'film_over':
            // Said once, not for as long as the screen repeats it.
            if (viewer.film) {
              const why = c.why === 'stuck' ? 'Its decoder showed nothing for 2 seconds.' : 'Its decoder failed.'
              deps.log(`film: a screen gets JPEG from now on, it could not show the H.264. ${why}`)
            }
            viewer.film = false
            endFilms(viewer)
            return
          case 'drawn': {
            const { next } = viewer
            viewer.next = null
            // Not found: it was sent before the screen asked for another tab, and takes no room any more.
            const at = c.n === undefined ? 0 : viewer.drawing.findIndex((way) => way.n === c.n)
            const [way] = at < 0 ? [] : viewer.drawing.splice(at, 1)
            if (way?.counts) {
              const now = performance.now()
              const lag = now - way.drawn
              viewer.quick = lag <= pacing.fastMs
              viewer.pace = pictureShown(viewer.pace, lag)
              if (way.filmed !== null) viewer.ahead = arrived(viewer.ahead, now - way.filmed, now)
            }
            if (next) show(viewer, next)
            return
          }
          case 'pace': {
            viewer.choice = paceChoices.find((x) => x === c.choice) ?? 'auto'
            if (tab !== null) paced(desk, tab)
            return
          }
          case 'input': {
            const { input } = c
            if (tab === null) return
            // A slow line has one JPEG on its way at a time. A glide would fill it with places nobody stops at, and
            // where the notch leads would show later.
            const whole = input.type === 'pointer' && input.notch && !viewer.film && !viewer.quick
            control('input', { profile: desk.key, tab, input: whole ? { ...input, notch: false } : input })
            return
          }
          case 'menu': {
            const { ask, at, modifiers, word } = c
            const look = tab === null ? null : lookUp('menu', { profile: desk.key, tab, at, modifiers, word })
            void Promise.resolve(look).then((r) => sink.tell({ type: 'menu', ask, spot: r?.spot ?? null }))
            return
          }
          case 'copy': {
            const { ask } = c
            const look = tab === null ? null : lookUp('selection', { profile: desk.key, tab })
            void Promise.resolve(look).then((r) => sink.tell({ type: 'copied', ask, text: r?.text ?? '' }))
            return
          }
          case 'find': {
            const { ask, text, step } = c
            const look = tab === null ? null : lookUp('find', { profile: desk.key, tab, text, step })
            void Promise.resolve(look).then((r) => sink.tell({ type: 'found', ask, ...(r ?? { at: 0, count: 0 }) }))
            return
          }
          case 'zoom':
            if (tab !== null) control('zoom', { profile: desk.key, tab, zoom: c.zoom })
            return
          case 'devtools': {
            const { ask } = c
            void devtools(c.tab, c.want).then((answer) => sink.tell({ type: 'devtools', ask, answer }))
            return
          }
          case 'resize':
            if (tab !== null) control('resize', { profile: desk.key, tab, size: c.size })
            return
          case 'dialog':
            if (tab !== null) control('answer_dialog', { profile: desk.key, tab, accept: c.accept, text: c.text })
            return
        }
      },
      /** Whether the login and the person's place in the project still hold. */
      holds(): boolean {
        const s = deps.resume(grantee)
        return s !== null && allowed(s)
      },
      close() {
        leave()
        endFilms(viewer)
        for (const id of [...viewer.tools]) closeTools(id)
        desk.viewers.delete(viewer)
      },
    }
  }

  // ——— Keeping up with who may ———

  /** What agents and people may do changes elsewhere, in many ways; this asks again instead of being told. */
  function sweep() {
    appPreviews.sweep()
    for (const desk of desks.values()) {
      const person = { kind: 'human', userId: desk.userId } as const
      if (!gate.holds(person, desk.projectId, 'view')) {
        shots.drop(desk.key)
        for (const id of [...desk.lanes.keys()]) void dropLane(desk, id)
        for (const v of [...desk.viewers]) v.sink.end('not_allowed')
        if (desk.running) void quietly(link?.ask('sleep', { profile: desk.key }))
        continue
      }
      for (const v of [...desk.viewers]) if (!deps.resume(v.grantee)) v.sink.end('not_allowed')
      const lanes = new Set([...desk.lanes.keys(), ...agentsWithTabs(desk)])
      for (const agentId of lanes) {
        if (browsing(agentId, desk.projectId) === null) {
          void dropLane(desk, agentId)
          continue
        }
        const lane = desk.lanes.get(agentId)
        if (!lane) continue
        if ([...lane.approvals.values()].some((a) => a.state === 'waiting' && expired(a))) changed(desk)
        const since = Math.max(lane.help?.at ?? 0, ...[...lane.approvals.values()].filter(isWaiting).map((a) => a.at))
        if (desk.running && Date.now() - since < browserPolicy.holdForHelpMs) {
          void quietly(link?.ask('touch', { profile: desk.key }))
        }
      }
    }
  }
  const timer = link ? setInterval(sweep, deps.sweepMs ?? 1000) : null
  timer?.unref()

  /** Deletes the logins of people who are no longer in the project, or whose project is gone: they could not clear them themselves. */
  async function tidy() {
    if (!link || !existsSync(deps.users)) return
    for (const userId of readdirSync(deps.users)) {
      const root = join(deps.users, userId, 'browser')
      if (!userId.startsWith('u') || !existsSync(root)) continue
      for (const projectId of readdirSync(root)) {
        const user = aina.user(userId as UserId)
        const project = aina.project(projectId as ProjectId)
        const role = project && (project.owner === userId ? 'owner' : aina.grant(userId as UserId, project.id))
        if (user && role) continue
        // Only once no Chromium runs in it: one still writing could put a link where this deletes. A program that
        // is not there runs none, since it ends them all when it loses aina.
        const ended = await link.ask('wipe', { profile: `${userId}/${projectId}` }).then(() => true, isGone)
        if (!ended) continue
        rmSync(join(root, projectId), { recursive: true, force: true })
        shots.drop(`${userId}/${projectId}`)
        desks.delete(`${userId}/${projectId}`)
      }
    }
  }

  /** The project was deleted: everyone's browser in it ends, with the logins it had. */
  async function forget(projectId: ProjectId) {
    const gone = [...desks.values()].filter((d) => d.projectId === projectId)
    for (const desk of gone) {
      for (const v of [...desk.viewers]) v.sink.end('not_allowed')
      desk.viewers.clear()
      await Promise.all([...desk.lanes.keys()].map((agentId) => dropLane(desk, agentId)))
    }
    appPreviews.forget(projectId)
    await tidy()
    for (const desk of gone) {
      shots.drop(desk.key)
      desks.delete(desk.key)
    }
  }

  return {
    /** In how many places something runs, without asking the program. */
    running,
    project: { agent: agentSide, person: personSide },
    account,
    icon,
    live,
    tidy,
    forget,
    /** Whether this aina has a browser program, reachable now or not. */
    exists: link !== null,
    settingsChanged,
    /** An admin changed what is open inside the network: connections it no longer covers end now. */
    addressesChanged(addresses: readonly OpenedAddress[]) {
      if (link?.connected) void quietly(link.ask('open_addresses', { addresses }))
    },
    /** Before the databases close: nothing here may ask them anything after that. */
    close() {
      clearInterval(judging)
      if (timer) clearInterval(timer)
      for (const d of desks.values()) d.viewers.clear()
      shots.clear()
      appPreviews.clear()
      desks.clear()
    },
    async stop() {
      clearInterval(judging)
      if (timer) clearInterval(timer)
      for (const d of desks.values()) {
        for (const v of [...d.viewers]) v.sink.end('closing')
        // The databases close next: nobody is told anything any more.
        d.viewers.clear()
      }
      appPreviews.clear()
      await link?.stop()
    },
  }
}

/** Where a project's browser is watched. */
const browserNode = (h: Handle) =>
  h
    .view()
    .nodes()
    .find((n) => n.kind === 'browser')

export type Browser = ReturnType<typeof createBrowser>
