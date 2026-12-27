/**
 * aina's side of the terminal: who may run what in which project, what its commands may reach, and what
 * people are shown. The terminal program (server/src/terminal/) does as it is told and knows none of this.
 *
 * A terminal belongs to a project, not to a person: whoever may develop in the project sees every command.
 * Agents run commands; a person types in a shell of their own. Anyone else in the project learns only that
 * something is running.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { basename } from 'node:path/posix'
import type { WriteMeta } from '../changes/committer'
import { atLeast, type Role } from '../core/access'
import { type Grantee, granteeOf, type Party, type Session } from '../core/actor'
import type { ChangeDetail, ChangeRecord } from '../core/change'
import { Abort, fail } from '../core/errors'
import { cleanName } from '../core/filename'
import { createRoom, turns } from '../core/flow'
import {
  type AddressId,
  type AgentId,
  type ChangeId,
  type FileId,
  newId,
  type ProjectId,
  type UserId,
} from '../core/ids'
import type { Language } from '../core/languages'
import type { HangUp } from '../core/live'
import { Picture } from '../core/picture'
import { type Refusal, readSite, siteCovers } from '../core/reach'
import type { GivenSettings } from '../core/settings'
import { inLanguage, serverLanguage } from '../core/speaking'
import { text } from '../core/text'
import { anyToken, type Gate, type Handle, type Mode } from '../gate/gate'
import type { Told } from '../programs/config'
import { isGone } from '../programs/link'
import { ProgramFailure } from '../programs/wire'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import type { Answer, Link } from '../terminal/link'
import type {
  Author,
  CommandInfo,
  Events,
  FailureCode,
  Limits,
  Problem,
  RequestName,
  Requests,
  Rules,
  TerminalEvent,
  Usage,
} from '../terminal/protocol'
import type { FaceBook, Faces } from './faces'
import type { Files } from './files'
import { type FinishUpload, receiveFile } from './receiving'
import { eventRecord } from './services'
import { createDevServers } from './terminal-dev'
import { cleanOutput, lastLines, shortened } from './terminal-output'

export const terminalPolicy = {
  /** Bun drops a request that is quiet for a minute. */
  maxWaitSeconds: 50,
  defaultWaitSeconds: 45,
  /** What one answer to an agent holds, in characters. */
  outputChars: 12_000,
  readLines: 2_000,
  readChars: 40_000,
  maxTextBytes: 5 * 1024 * 1024,
  /** How much of a command's text the project's history keeps. */
  loggedChars: 2_000,
  blockedShown: 30,
  /** Ended commands shown for each project. The terminal program keeps as many. */
  kept: 50,
  maxSites: 200,
  /** One message to a watching screen. */
  frameBytes: 128 * 1024,
  /** What npm sent and the commands have not taken yet. */
  npmRoom: { all: 256 * 1024 * 1024, each: 96 * 1024 * 1024 },
  /** What a package's file takes of that room while it goes through, however big it is: more than it holds. */
  npmStreamBytes: 8 * 1024 * 1024,
  /** Answers of npm on their way here, or waiting for that room. */
  npmAtOnce: 8,
  /** How long a command may take to read one of them: a package may be 128 MB. */
  npmReadMs: 180_000,
  /** Between two tries to write down what could not be written: doubled each time, up to the second. */
  retryMs: [1_000, 60_000],
} as const

/** What a card on the project's page shows: the end of what was written last. */
export type TerminalPreview =
  | { readonly unchanged: true; readonly mark: string }
  | { readonly unchanged: false; readonly mark: string; readonly lines: readonly string[] }
const noPreview: TerminalPreview = { unchanged: false, mark: '', lines: [] }
/** How much of the end of an output is read for it. */
const previewBytes = 4096

export type TerminalNotReady = 'off' | 'absent' | 'no_program' | 'closed' | Problem

/** What aina tells the program about a command, to get back with it: also after aina was restarted. */
type Tag = {
  readonly meta: WriteMeta
  readonly change: ChangeId
  readonly user: UserId
  readonly agent: AgentId | null
  readonly grantee: Grantee | null
  /** Shows that aina wrote this and nobody changed it. Checked where it opens something. */
  readonly seal: string
}
type Unsealed = Omit<Tag, 'seal'>
type Command = { readonly info: CommandInfo; readonly tag: Tag }

type Blocked = { readonly host: string; readonly port: number; readonly why: Refusal; at: number; count: number }
type Desk = {
  readonly projectId: ProjectId
  readonly commands: Map<string, Command>
  usage: Usage
  readonly blocked: Map<string, Blocked>
  readonly viewers: Set<Viewer>
  /** How far each agent has read each command. */
  readonly read: Map<string, number>
  /** Up to when each agent has heard that ~/app went forward, so what it read before may have changed. */
  readonly heard: Map<AgentId, number>
  /** The program was asked what it has of this project, since it was last connected. */
  loaded: Promise<void> | null
  /** What was known when the connection last dropped. What the program has none of afterwards is gone. */
  readonly before: Set<string>
}

export type TerminalSink = {
  tell(message: object): void
  /**
   * Bytes a command wrote. `gap`: what came between the last frame and this one is gone. `old`: it was all
   * there when they began to watch, so a question in it for the terminal has had its answer.
   */
  show(
    head: { readonly id: string; readonly from: number; readonly gap: boolean; readonly old: boolean },
    bytes: Uint8Array,
  ): void
  end(why: HangUp): void
}
export type TerminalCommand =
  | { readonly type: 'watch'; readonly id: string | null }
  | { readonly type: 'drawn' }
  | { readonly type: 'input'; readonly id: string; readonly data: string }
  | { readonly type: 'resize'; readonly id: string; readonly cols: number; readonly rows: number }
type Viewer = {
  readonly sink: TerminalSink
  readonly session: Session
  readonly grantee: Grantee
  /** They could develop when they came. When that changes they start over. */
  readonly developer: boolean
  /** What they look at. A new object for each choice, so an answer for an earlier one is told apart. */
  watching: {
    readonly id: string
    at: number
    /** How much there was when they began. null until the first answer says so. */
    old: number | null
    /** The program was asked for the next piece and has not answered. */
    asking: boolean
    /** There may be more than was asked for. */
    more: boolean
    /** The sizes of the frames sent and not drawn yet, oldest first. */
    readonly undrawn: number[]
  } | null
  telling: boolean
  /** Whether the login and the person's place in the project still are what they were. */
  readonly holds: () => boolean
}

export type TerminalDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly faces: FaceBook
  readonly files: Files
  readonly finishUpload: FinishUpload
  readonly resume: (grantee: Grantee) => Session | null
  /** Where main of the project's repo is, or undefined when it has no app for them. */
  readonly repo: (h: Handle) => Promise<string | null | undefined>
  /** git over HTTP, the same as from outside, in the name of whoever was handed `grantee`. null: they no longer may. */
  readonly git: (grantee: Grantee, project: ProjectId, request: Request, path: string) => Promise<Response | null>
  /** npm, asked for a project: a list of versions or a file (apps/packages/mirror.ts). A refusal is in words. */
  readonly npm: (project: ProjectId, path: string, accept: string | null) => Promise<Response>
  /** `absent`: there is no program here, nor a way to start one. */
  readonly connect: (onEvent: (e: TerminalEvent) => void, onClose: () => void) => Link | 'absent'
  /** Whether an admin wants it offered, and what else they set: asked again at `settingsChanged`. */
  readonly on: () => boolean
  readonly told: () => Told
  /** Whether a project has a working folder. */
  readonly hasFolder: (project: ProjectId) => boolean
  readonly log: (message: string) => void
  readonly sweepMs?: number | undefined
}

/** What each failure of the program is called, to whoever asked. */
type Words = Readonly<Record<FailureCode, string | ((detail: string) => string)>>

const tellMs = 100
const isRunning = (c: Command) => c.info.end === null
const secondsOf = ({ startedAt, end }: CommandInfo) =>
  Math.round((Date.parse(end?.at ?? new Date().toISOString()) - Date.parse(startedAt)) / 100) / 10

export function createTerminal(deps: TerminalDeps) {
  const { aina, gate } = deps
  const sealKey = aina.serverKey('terminal-command', () => randomBytes(32).toString('hex'))
  const desks = new Map<ProjectId, Desk>()
  const reached = deps.connect(onEvent, onClose)
  const link = reached === 'absent' ? null : reached
  let why: TerminalNotReady | null = link ? null : 'absent'
  let known: Requests['hello']['out'] | null = null
  let asked = 0

  /**
   * For what runs on its own, on a timer or on the program's word: nobody is there to be told, and an
   * exception would end aina for everyone.
   */
  function safely(what: string, work: () => void) {
    try {
      work()
    } catch (e) {
      report(what, e)
    }
  }
  const report = (what: string, e: unknown) =>
    deps.log(`terminal, ${what}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)

  // ——— The program ———

  async function check(): Promise<TerminalNotReady | null> {
    if (!link || isShut()) return why
    if (known && link.connected) return why
    if (why !== null && Date.now() - asked < 5_000) return why
    asked = Date.now()
    try {
      const { value } = await link.ask('hello', {})
      if (isShut()) return why
      known = value
      why = value.problem
      void told()
      if (!why) tidied = tidy(link).catch((e) => report('tidying', e))
    } catch {
      known = null
      if (!isShut()) why = 'no_program'
    }
    return why
  }
  const isOff = () => why === 'off'
  const isShut = () => isOff() || why === 'closed'
  if (link && !deps.on()) {
    link.rest()
    why = 'off'
  }

  /** Switched off, every command ends, and its end is written down. The projects' folders stay. */
  async function applySettings() {
    if (!link || why === 'closed') return
    if (!deps.on()) {
      if (isOff()) return
      why = 'off'
      await endAll(link)
      link.rest()
      for (const desk of desks.values()) changed(desk)
      return
    }
    if (isOff()) {
      why = null
      link.wake()
      await check()
      for (const desk of desks.values()) changed(desk)
    } else if (link.connected) {
      await quietly(link.ask('configure', deps.told()))
      // Also whether it can still offer anything: told an address it cannot read, it does not.
      const now = (await link.ask('hello', {}).catch(() => null))?.value ?? null
      if (isShut()) return
      known = now
      if (now && now.problem !== why) {
        why = now.problem
        for (const desk of desks.values()) changed(desk)
      }
    }
  }
  /** One after the other: switched on again while its commands still end, it has to have ended first. */
  let applying = Promise.resolve()
  function settingsChanged(): Promise<void> {
    applying = applying.then(applySettings).catch((e) => report('changed settings', e))
    return applying
  }
  /** In turn with the settings, so that it is not switched on or off halfway. */
  function whileOff(work: () => Promise<void>): Promise<void> {
    const done = applying.then(async () => {
      if (!link || !isOff()) return
      link.wake()
      await work().finally(() => link.rest())
    })
    applying = done.catch(() => undefined)
    return done
  }
  async function endAll(from: Link) {
    const open = [...desks.values()].filter((d) => runningOf(d).length > 0)
    if (from.connected) {
      await Promise.all(open.map((d) => quietly(from.ask('stop_project', { project: d.projectId }))))
    }
    // The program that ran these is gone, or did not say.
    for (const d of open) for (const { info } of runningOf(d)) take(d, { ...info, written: 0, end: lostNow() })
  }

  /**
   * Deletes the working folders of projects that are gone, and writes down what ended while aina was away.
   * Each time the program is reached: in compose it starts after aina, so aina's own start is too early.
   */
  let tidied = Promise.resolve()
  async function tidy(to: Link) {
    const projects = aina.projectSummaries().map((p) => p.id)
    await quietly(to.ask('keep', { projects }))
    for (const id of projects) await load(deskOf(id))
  }

  /** Every request to the program, with its failures in words an agent or a person can act on. */
  async function ask<N extends RequestName>(
    name: N,
    input: Requests[N]['in'],
    body?: Uint8Array,
    words: Words = text.terminal.failures,
  ): Promise<Answer<N>> {
    const problem = await check()
    if (!link || problem) return fail.notAllowed(text.terminal.notReady[problem ?? 'absent'])
    try {
      return await link.ask(name, input, body)
    } catch (e) {
      if (!(e instanceof ProgramFailure)) throw e
      if (isGone(e)) known = null
      const said = words[e.code as FailureCode]
      return fail.notAllowed(typeof said === 'function' ? said(e.detail) : said)
    }
  }
  /** The same for a person, who has no tools to be sent to. */
  const askFor = <N extends RequestName>(name: N, input: Requests[N]['in']) =>
    ask(name, input, undefined, { ...text.terminal.failures, ...text.terminal.failuresForPeople })
  const quietly = async (p: Promise<unknown> | undefined) => {
    await p?.catch(() => undefined)
  }

  const running = () => [...desks.values()].filter((d) => runningOf(d).length > 0).length
  const deskOf = (projectId: ProjectId): Desk => {
    let desk = desks.get(projectId)
    if (!desk) {
      desk = {
        projectId,
        commands: new Map(),
        usage: { memoryMb: 0, diskMb: null },
        blocked: new Map(),
        viewers: new Set(),
        read: new Map(),
        heard: new Map(),
        loaded: null,
        before: new Set(),
      }
      desks.set(projectId, desk)
    }
    return desk
  }

  /** What the program still has of a project, from before aina or its connection came back. */
  function load(desk: Desk): Promise<void> {
    desk.loaded ??= (async () => {
      const { value } = await ask('list', { project: desk.projectId })
      const has = new Set(value.commands.map((c) => c.id))
      for (const id of desk.before) {
        const known = desk.commands.get(id)
        if (!known || has.has(id)) continue
        // Its output went with the program that ran it.
        if (isRunning(known)) take(desk, { ...known.info, written: 0, end: lostNow() })
        else forget(desk, id)
      }
      desk.before.clear()
      for (const info of value.commands) take(desk, info)
      desk.usage = value.usage
    })().catch((e) => {
      desk.loaded = null
      if (!(e instanceof Abort)) report('reading what runs', e)
    })
    return desk.loaded
  }
  const lostNow = () => ({ at: new Date().toISOString(), code: null, why: 'lost' }) as const

  function take(desk: Desk, info: CommandInfo) {
    const known = desk.commands.get(info.id)
    // Its end can arrive before the list that still has it running is looked at.
    if (known?.info.end && !info.end) return
    const command: Command = { info, tag: known?.tag ?? (JSON.parse(info.tag) as Tag) }
    desk.commands.set(info.id, command)
    if (!info.end) return
    if (!known?.info.end) record(desk, command)
    const ended = [...desk.commands.values()].filter((c) => !isRunning(c))
    for (const { info: old } of ended.slice(0, Math.max(0, ended.length - terminalPolicy.kept))) forget(desk, old.id)
  }
  function forget(desk: Desk, id: string) {
    desk.commands.delete(id)
    for (const key of desk.read.keys()) if (key.endsWith(`:${id}`)) desk.read.delete(key)
  }

  // ——— What is written down ———

  const unwritten = new Map<ChangeId, { readonly projectId: ProjectId; readonly event: ChangeRecord }>()
  /** Something is in aina.db and not yet in its project's log. */
  let unmoved = false
  /** The first time no later than the next look at everything. */
  const soonMs = Math.min(terminalPolicy.retryMs[0], deps.sweepMs ?? Number.POSITIVE_INFINITY)
  let retryMs = soonMs
  let retryAt = 0

  /**
   * Writes an event into the project's history, now or, when that fails (a full disk, a broken log), later.
   * Nobody waits for the answer: what it says has already happened.
   */
  function note(projectId: ProjectId, event: ChangeRecord) {
    unwritten.set(event.id, { projectId, event })
    if (Date.now() >= retryAt) writeDown()
  }
  function writeDown() {
    const failures: unknown[] = []
    for (const [id, { projectId, event }] of unwritten) {
      try {
        if (aina.project(projectId)) aina.withEvent(projectId, event, () => {})
        unwritten.delete(id)
      } catch (e) {
        failures.push(e)
      }
    }
    // Also after a failure: the same event can still wait there from before aina restarted.
    try {
      deps.stores.drainEvents()
      unmoved = false
    } catch (e) {
      unmoved = true
      failures.push(e)
    }
    if (failures.length === 0) {
      retryMs = soonMs
      retryAt = 0
      return
    }
    report(`writing down what ran (${failures.length} failed, again in ${retryMs / 1000} s)`, failures[0])
    retryAt = Date.now() + retryMs
    retryMs = Math.min(retryMs * 2, terminalPolicy.retryMs[1])
  }

  function inHistory(projectId: ProjectId, change: ChangeId): boolean {
    try {
      return deps.stores.hasEvent(projectId, change)
    } catch {
      return false
    }
  }

  /** The change's id was made when the command started, so writing it again after a restart adds nothing. */
  function record(desk: Desk, { info, tag }: Command) {
    if (!info.end || why === 'closed') return
    const { code, why: ended } = info.end
    const seconds = secondsOf(info)
    const detail: ChangeDetail =
      info.kind === 'shell'
        ? { change: 'terminal_shell', open: false, seconds }
        : {
            change: 'terminal_command',
            text: info.text.slice(0, terminalPolicy.loggedChars),
            code,
            why: ended,
            seconds,
          }
    // After aina restarts the program lists again what ended before, and nearly all of it is in the history.
    if (inHistory(desk.projectId, tag.change)) return
    note(desk.projectId, { ...eventRecord(tag.meta, 0, detail), id: tag.change, at: info.end.at })
  }

  function onEvent(e: TerminalEvent) {
    safely(`the event ${e.event}`, () => happened(e))
  }
  function happened(e: TerminalEvent) {
    if (e.event === 'git') return void inLanguage(languageOf(e.value.tag), () => serveGit(e.value))
    if (e.event === 'npm') return void inLanguage(languageOf(e.value.tag), () => serveNpm(e.value))
    if (e.event === 'dev_said') return dev.said(e.value.socket, e.value.data)
    if (e.event === 'dev_gone') return dev.gone(e.value.socket)
    const desk = desks.get(e.value.project as ProjectId)
    if (!desk) return
    switch (e.event) {
      case 'output':
        for (const v of desk.viewers) if (v.watching?.id === e.value.id) pump(desk, v)
        return
      case 'command':
        take(desk, e.value.command)
        break
      case 'usage':
        desk.usage = { memoryMb: e.value.memoryMb, diskMb: e.value.diskMb }
        break
      case 'refused': {
        const { host, port, why: refusal } = e.value
        const key = `${host}:${port}:${refusal}`
        const count = (desk.blocked.get(key)?.count ?? 0) + 1
        desk.blocked.delete(key)
        desk.blocked.set(key, { host, port, why: refusal, at: Date.now(), count })
        const [oldest] = desk.blocked.keys()
        if (oldest && desk.blocked.size > terminalPolicy.blockedShown) desk.blocked.delete(oldest)
        break
      }
    }
    changed(desk)
  }

  const dev = createDevServers({ link: async () => ((await check()) === null ? link : null), report })

  // ——— git and pnpm from inside ———

  /** What a command's git and pnpm are answered in: as the agent reads everything else (docs/decisions/59). */
  function languageOf(note: string): Language {
    try {
      return aina.user((JSON.parse(note) as Tag).user)?.language ?? serverLanguage()
    } catch {
      return serverLanguage()
    }
  }

  /** Over all that says who a command runs for and where, with a key the program never holds. */
  const sealOf = (projectId: ProjectId, { change, user, agent, grantee }: Unsealed) =>
    createHmac('sha256', sealKey)
      .update(JSON.stringify([projectId, change, user, agent, grantee]))
      .digest('hex')

  /** Why a command may not have what it asks for, as it gets it, or whom it asks for. */
  function callerOf(projectId: ProjectId, tag: Tag): Grantee | Response {
    const refused = (said: string, status: number) =>
      new Response(said, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    if (tag.seal !== sealOf(projectId, tag) || !tag.grantee) return refused(text.apps.git.notFound, 404)
    if (tag.agent && aina.terminal.paused(tag.agent, projectId)) return refused(`${text.terminal.rules.paused}\n`, 403)
    const may = gate.holds(partyOf(tag), projectId, 'develop') && gate.hasNode(projectId, 'terminal')
    return may ? tag.grantee : refused(text.apps.git.notFound, 404)
  }

  /**
   * One request of a command's git for its project's repo. From here on it is what git from outside is
   * (adapters/git.ts); only who asks is known from the command and not from a token.
   */
  async function serveGit({ project, exchange, tag: note, method, path, search, headers }: Events['git']) {
    if (!link) return
    const { ask } = link
    const at = { project, exchange }
    const projectId = project as ProjectId
    try {
      const tag = JSON.parse(note) as Tag
      const sent = () =>
        new ReadableStream<Uint8Array>({
          async pull(c) {
            const { value, body } = await ask('door_take', at)
            // It took time to arrive. What is refused now is as if it never did.
            if (callerOf(projectId, tag) instanceof Response) return c.error(new Error('no longer allowed'))
            if (body.length) c.enqueue(body)
            if (value.last) c.close()
          },
        })
      const answered = async (): Promise<Response> => {
        const caller = callerOf(projectId, tag)
        if (caller instanceof Response) return caller
        const request = new Request(`http://aina/${path}${search}`, {
          ...{ method, headers },
          body: method === 'POST' ? sent() : null,
        })
        const answer = await deps.git(caller, projectId, request, path)
        return answer ?? new Response(text.apps.git.notFound, { status: 404 })
      }
      const answer = await answered()
      const type = answer.headers.get('content-type') ?? 'text/plain'
      try {
        await ask('door_answer', { ...at, status: answer.status, type, note: null })
      } catch (e) {
        await answer.body?.cancel()
        throw e
      }
      for await (const piece of answer.body ?? []) await ask('door_give', { ...at, last: false }, piece)
      await ask('door_give', { ...at, last: true })
    } catch (e) {
      // git was stopped with its command, or the program is gone.
      if (!(e instanceof ProgramFailure)) report('git', e)
      await quietly(ask('door_drop', at))
    }
  }

  const npmRoom = createRoom(terminalPolicy.npmRoom)
  const npmTurn = turns(terminalPolicy.npmAtOnce)
  /** One GET of a command's pnpm. Who asks is judged as for git, once more when npm has answered. */
  async function serveNpm({ project, exchange, tag: note, path, accept }: Events['npm']) {
    if (!link) return
    const { ask } = link
    const at = { project, exchange }
    const projectId = project as ProjectId
    let giveBack: () => void = () => undefined
    let sending: Response | null = null
    try {
      const tag = JSON.parse(note) as Tag
      const refused = () => {
        const caller = callerOf(projectId, tag)
        if (caller instanceof Response && caller.status === 403) return caller
        const archived = aina.project(projectId)?.lifecycle === 'retired'
        const may = !(caller instanceof Response) && !archived && deps.resume(caller)
        return may ? null : new Response(text.terminal.npm.notAllowed, { status: 404 })
      }
      const answered = async () => {
        const res = await deps.npm(projectId, path, accept)
        sending = res
        // A package's file goes on as it comes, so only what is on its way is held. A list is whole.
        const whole = res.headers.get('content-type') === 'application/octet-stream' ? null : await res.arrayBuffer()
        for (let tries = 0; tries < 100; tries++) {
          const back = npmRoom.take(project, whole?.byteLength ?? terminalPolicy.npmStreamBytes)
          if (back) {
            giveBack = back
            return new Response(whole ?? res.body, res)
          }
          await Bun.sleep(100)
        }
        return new Response(text.terminal.npm.busy, { status: 503 })
      }
      const answer = refused() ?? (await npmTurn(answered))
      const last = refused() ?? answer
      const refusal = last.ok ? null : Buffer.from(await last.arrayBuffer())
      const type = last.headers.get('content-type') ?? 'text/plain'
      await ask('door_answer', { ...at, status: last.status, type, note: refusal?.toString().trim() ?? null })
      const size = terminalPolicy.frameBytes
      const until = performance.now() + terminalPolicy.npmReadMs
      for await (const part of refusal ? [refusal] : (last.body ?? [])) {
        for (let i = 0; i < part.length; i += size) {
          if (performance.now() > until) throw new ProgramFailure('timeout', 'npm')
          await ask('door_give', { ...at, last: false }, Buffer.from(part.subarray(i, i + size)))
        }
      }
      await ask('door_give', { ...at, last: true })
    } catch (e) {
      if (!(e instanceof ProgramFailure)) report('npm', e)
      await quietly(ask('door_drop', at))
    } finally {
      // What was not passed on is not read: a list, or a file already sent, has nothing left.
      void (sending as Response | null)?.body?.cancel().catch(() => undefined)
      giveBack()
    }
  }

  function onClose() {
    known = null
    dev.allGone()
    for (const desk of desks.values()) {
      desk.loaded = null
      for (const id of desk.commands.keys()) desk.before.add(id)
      changed(desk)
    }
  }

  // ——— What commands may reach ———

  const openedFor = (projectId: ProjectId) => {
    const allowed = new Set(aina.terminal.addresses(projectId))
    return aina.addresses.all().flatMap((a) => (a.terminal ? [{ ...a, allowed: allowed.has(a.id) }] : []))
  }
  const rulesOf = (projectId: ProjectId): Rules => ({
    sites: aina.terminal.sites(projectId),
    opened: openedFor(projectId).flatMap(({ host, ports, allowed }) => (allowed ? [{ host, ports }] : [])),
  })
  let readings = 0
  /** Counted, so the program can tell an older reading that arrives later. */
  const readRules = (projectId: ProjectId) => ({ rules: rulesOf(projectId), rulesAt: ++readings })
  async function rulesChanged(desk: Desk) {
    const read = readRules(desk.projectId)
    const { rules } = read
    for (const [key, b] of desk.blocked) if (rules.sites.some((s) => siteCovers(s, b))) desk.blocked.delete(key)
    changed(desk)
    if (link?.connected) await quietly(link.ask('rules', { project: desk.projectId, ...read }))
  }

  // ——— What people see ———

  const nameOf = ({ user, agent }: Tag) => (agent ? aina.agent(agent)?.name : aina.user(user)?.name) ?? ''
  const runningOf = (desk: Desk | undefined) => [...(desk?.commands.values() ?? [])].filter(isRunning)

  /** Someone who only takes part learns who is working here, and no more. */
  const outline = (desk: Desk | undefined, seen: Faces) => ({
    running: [...new Set(runningOf(desk).flatMap((c) => c.tag.agent ?? []))].flatMap((id) => seen.agent(id) ?? []),
  })

  async function state(h: Handle) {
    const userId = personOf(h)
    const desk = deskOf(h.project.id)
    const problem = await check()
    if (!problem) await load(desk)
    return shown(openedAgain(h), userId, desk, problem)
  }

  function shown(h: Handle, userId: UserId, desk: Desk, problem: TerminalNotReady | null) {
    const seen = deps.faces.of(h.session)
    const base = {
      problem: problem && text.terminal.notReady[problem],
      why: problem,
      kind: known?.kind ?? null,
      ...outline(desk, seen),
    }
    if (!atLeast(h.role, 'develop')) return { ...base, inside: null }
    const owner = h.role === 'owner'
    return {
      ...base,
      inside: {
        /** Newest first. A shell is the person's own: nobody else reads what they type. */
        commands: [...desk.commands.values()].reverse().flatMap((c) => {
          const { info, tag } = c
          if (info.kind === 'shell' && tag.user !== userId) return []
          return [
            {
              id: info.id,
              kind: info.kind,
              text: info.text,
              by: nameOf(tag),
              /** null: a person's own shell. */
              agent: tag.agent && seen.agent(tag.agent),
              reason: tag.meta.reason,
              startedAt: info.startedAt,
              end: info.end,
            },
          ]
        }),
        otherShells: runningOf(desk).filter((c) => c.info.kind === 'shell' && c.tag.user !== userId).length,
        usage: desk.usage,
        limits: known?.limits ?? null,
        agents: gate.agentsIn(desk.projectId, 'develop').map((agent) => ({
          agentId: agent.id,
          name: agent.name,
          ...seen.image(agent.id),
          owner: agent.owner === userId ? null : (aina.user(agent.owner)?.name ?? ''),
          paused: aina.terminal.paused(agent.id, desk.projectId),
          mayPause: owner || agent.owner === userId,
        })),
        /** Whether this person decides what commands may reach. */
        mayAllow: owner,
        sites: aina.terminal.sites(desk.projectId),
        addresses: openedFor(desk.projectId).flatMap(({ id, host, ports, allowed }) =>
          owner || allowed ? [{ id, host, ports, allowed }] : [],
        ),
        blocked: [...desk.blocked.values()].reverse().map((b) => ({ ...b, at: new Date(b.at).toISOString() })),
      },
    }
  }

  /** Tells everyone watching, soon and once for many changes. */
  function changed(desk: Desk) {
    for (const v of desk.viewers) {
      if (v.telling) continue
      v.telling = true
      setTimeout(() => {
        v.telling = false
        if (desk.viewers.has(v)) safely('telling a viewer', () => tell(desk, v))
      }, tellMs).unref()
    }
  }
  function tell(desk: Desk, v: Viewer) {
    const session = deps.resume(v.grantee)
    const h = session && gate.open(session, desk.projectId, { mode: 'read', role: 'view' })
    if (!session || !h?.ok || session.actor.kind !== 'human') return v.sink.end('not_allowed')
    v.sink.tell({ type: 'state', state: shown(h.value, session.actor.userId, desk, why) })
  }

  // ——— Whether they still may ———

  /**
   * What a call was allowed at its start says nothing about now, once it has waited: the login or token, the
   * place in the project and the project itself are asked again, as for a new call. Refuses as that would.
   */
  function openedAgain<M extends Mode, R extends Role>(h: Handle<M, R>): Handle<M, R> {
    const grantee = granteeOf(h.session)
    const session = grantee && deps.resume(grantee)
    if (!session) return fail.notFound()
    const now = gate.open(session, h.project.id, { mode: h.mode, role: h.minimum })
    if (!now.ok) throw new Abort(now.error)
    return now.value
  }

  // ——— What an agent may do ———

  const partyOf = (tag: Tag): Party =>
    tag.agent ? anyToken({ id: tag.agent, owner: tag.user }) : { kind: 'human', userId: tag.user }

  type AgentHandle = Handle<'write', 'develop'>
  /** What an agent's call works with. Everything it waits for goes through `step` or `settled`. */
  type Call = {
    readonly desk: Desk
    readonly agentId: AgentId
    readonly owner: UserId
    /** Refuses unless this agent may use this project's terminal this very moment. */
    readonly still: () => AgentHandle
    /** One request to the program, sent only while the agent may, and answered only if it still may then. */
    readonly step: typeof ask
    /** Waits, then asks again: a refusal comes before the answer, and before what went wrong. */
    readonly settled: <V>(waiting: Promise<V>) => Promise<V>
  }

  async function asAgent<T>(h: AgentHandle, work: (call: Call) => Promise<T>): Promise<T> {
    const { actor } = h.session
    if (actor.kind !== 'agent') return fail.notFound()
    const { agentId, owner } = actor
    const desk = deskOf(h.project.id)
    const still = () => {
      const now = openedAgain(h)
      if (aina.terminal.paused(agentId, h.project.id)) fail.notAllowed(text.terminal.rules.paused)
      if (!terminalNode(now)) fail.notAllowed(text.terminal.rules.noNode)
      return now
    }
    const settled: Call['settled'] = async (waiting) => {
      try {
        return await waiting
      } finally {
        still()
      }
    }
    const step: typeof ask = (...request) => {
      still()
      return settled(ask(...request))
    }
    still()
    const problem = await settled(check())
    if (problem) fail.notAllowed(text.terminal.notReady[problem])
    await settled(load(desk))
    return settled(work({ desk, agentId, owner, still, step, settled }))
  }

  const tagFor = (h: Handle, meta: WriteMeta, user: UserId, agent: AgentId | null): string => {
    const said: Unsealed = { meta, change: newId.change(), user, agent, grantee: granteeOf(h.session) }
    const tag: Tag = { ...said, seal: sealOf(h.project.id, said) }
    return JSON.stringify(tag)
  }

  /** What the commits say that someone's command makes. No real address of theirs: commits travel. */
  function authorOf(user: UserId, agent: AgentId | null): Author {
    const id = agent ?? user
    const name = (agent ? aina.agent(agent)?.name : aina.user(user)?.name) ?? ''
    // git leaves these out, and refuses a name with nothing left.
    const kept = name.replace(/[<>\p{Cc}]/gu, '').trim()
    return { name: /[^\s.,:;"'\\]/.test(kept) ? kept : id, email: `${id}@localhost` }
  }

  /**
   * The project's repo at ~/app, from the first time anyone needs it. `latest` also brings what others
   * pushed, if nothing stands in the way. `there` changes no file: whoever is about to write knows them as
   * they were, and would put them back. Answers with what the agent has to be told of it, once it is told.
   */
  async function repoFor(
    { desk, agentId, owner, still, step }: Call,
    meta: WriteMeta,
    want: 'latest' | 'there',
  ): Promise<() => { repo?: string }> {
    const h = still()
    const head = await deps.repo(h)
    if (head === undefined) return () => ({})
    const { value } = await step('checkout', {
      project: desk.projectId,
      tag: tagFor(h, meta, owner, agentId),
      author: authorOf(owner, agentId),
      head: want === 'latest' ? head : null,
      ...readRules(desk.projectId),
    })
    return () => {
      const { moved, ...states } = text.terminal.repo
      const says = [
        ...(value.movedAt > (desk.heard.get(agentId) ?? 0) ? [moved] : []),
        ...(value.state === 'ready' ? [] : [states[value.state]]),
      ]
      desk.heard.set(agentId, value.movedAt)
      return says.length ? { repo: says.join('\n') } : {}
    }
  }

  /** What this agent has not read yet of a command, in a form that costs little to read. */
  async function reportOf({ desk, agentId, step }: Call, info: CommandInfo, all: boolean) {
    const key = `${agentId}:${info.id}`
    const from = all ? 0 : (desk.read.get(key) ?? 0)
    const pieces: Buffer[] = []
    let lost = false
    let at = from
    while (at < info.written) {
      const { value, body } = await step('output', { project: desk.projectId, id: info.id, from: at, max: 1024 * 1024 })
      if (value.from > at) {
        lost = true
        pieces.push(Buffer.from(`\n${text.terminal.dropped(value.from - at)}\n`))
      }
      pieces.push(body)
      at = value.from + body.length
      if (body.length === 0) break
    }
    desk.read.set(key, at)
    const { shown: output, omitted } = shortened(
      cleanOutput(Buffer.concat(pieces).toString()),
      terminalPolicy.outputChars,
    )
    const since = Date.parse(info.startedAt)
    const blocked = [...desk.blocked.values()].filter((b) => b.at >= since)
    const { end } = info
    return {
      id: info.id,
      ...(end ? { exitCode: end.code } : { running: true }),
      seconds: secondsOf(info),
      ...(end && end.why !== 'exited' ? { stopped: text.terminal.ended[end.why] } : {}),
      output,
      ...(omitted || lost ? { shortened: text.terminal.shortened } : {}),
      ...(blocked.length
        ? {
            blocked: blocked
              .slice(-5)
              .map((b) => ({ host: `${b.host}:${b.port}`, hint: text.terminal.blocked[b.why] })),
          }
        : {}),
      ...(end ? {} : { hint: text.terminal.stillRunning }),
    }
  }

  const agentSide = {
    run: (h: AgentHandle, meta: WriteMeta, i: { command: string; wait: number; timeout: number | null }) => {
      // Making the repo ready is part of the wait: a client or the server would not wait for both.
      const until = Date.now() + i.wait * 1000
      return asAgent(h, async (call) => {
        const { desk, agentId, owner, step } = call
        const project = desk.projectId
        const repo = await repoFor(call, meta, 'latest')
        const { value: started } = await step('run', {
          project,
          text: i.command,
          tag: tagFor(h, meta, owner, agentId),
          author: authorOf(owner, agentId),
          minutes: i.timeout === null ? null : i.timeout / 60,
          ...readRules(project),
        })
        const { value: info } = await step('wait', { project, id: started.id, ms: Math.max(0, until - Date.now()) })
        return { ...(await reportOf(call, info, true)), ...repo() }
      })
    },

    check: (h: AgentHandle, i: { id: string; wait: number; stop: boolean; all: boolean }) =>
      asAgent(h, async (call) => {
        const { desk, agentId, step } = call
        const command = desk.commands.get(i.id)
        // Another person's shell is not there for an agent, whatever id it guesses.
        if (!command || command.info.kind === 'shell') return fail.notAllowed(text.terminal.failures.unknown_command)
        if (i.stop && command.tag.agent !== agentId) return fail.notAllowed(text.terminal.rules.notYours)
        // The program may be another one since, which never heard of it.
        if (command.info.end) return reportOf(call, command.info, i.all)
        const at = { project: desk.projectId, id: i.id }
        const { value: info } = i.stop ? await step('stop', at) : await step('wait', { ...at, ms: i.wait * 1000 })
        return reportOf(call, info, i.all)
      }),

    readFile: (h: AgentHandle, meta: WriteMeta, i: { path: string; offset: number; limit: number }) =>
      asAgent(h, async (call) => {
        const { desk, step } = call
        const repo = await repoFor(call, meta, 'latest')
        const max = terminalPolicy.maxTextBytes
        const { value, body } = await step('read_file', { project: desk.projectId, path: i.path, offset: 0, max })
        const mime = pictureOf(body)
        if (mime && value.size <= max) return { path: value.path, picture: new Picture(mime, body), ...repo() }
        if (body.subarray(0, 8192).includes(0)) return fail.notAllowed(text.terminal.rules.notText(value.path))
        if (value.size > max) return fail.notAllowed(text.terminal.rules.tooLong(value.path))
        const lines = textIn(value.path, body).split('\n')
        if (lines.at(-1) === '') lines.pop()
        const wanted = lines.slice(i.offset - 1, i.offset - 1 + i.limit)
        const given: string[] = []
        let room: number = terminalPolicy.readChars
        for (const l of wanted) {
          room -= l.length + 1
          if (room < 0 && given.length) break
          given.push(l)
        }
        const next = i.offset + given.length
        return {
          path: value.path,
          text: given.join('\n').slice(0, terminalPolicy.readChars),
          ...(next <= lines.length ? { next, lines: lines.length } : {}),
          ...repo(),
        }
      }),

    writeFile: (h: AgentHandle, meta: WriteMeta, i: { path: string; content: string }) =>
      asAgent(h, async (call) => {
        // Before the file: made first, it would stand where the repo belongs.
        await repoFor(call, meta, 'there')
        const { desk, step } = call
        return (await step('write_file', { project: desk.projectId, path: i.path }, Buffer.from(i.content))).value
      }),

    editFile: (h: AgentHandle, meta: WriteMeta, i: { path: string; oldText: string; newText: string }) =>
      asAgent(h, async (call) => {
        const { desk, step } = call
        await repoFor(call, meta, 'there')
        const project = desk.projectId
        const max = terminalPolicy.maxTextBytes
        const { value, body } = await step('read_file', { project, path: i.path, offset: 0, max })
        if (value.size > max) return fail.notAllowed(text.terminal.rules.tooLong(value.path))
        const before = textIn(value.path, body)
        const at = before.indexOf(i.oldText)
        if (at < 0) return fail.notAllowed(text.terminal.rules.notFound(value.path))
        if (before.indexOf(i.oldText, at + 1) >= 0) return fail.notAllowed(text.terminal.rules.foundMany)
        const after = Buffer.from(before.slice(0, at) + i.newText + before.slice(at + i.oldText.length))
        if (after.length > max) return fail.notAllowed(text.terminal.rules.wouldBeTooLong(value.path, max))
        return (await step('write_file', { project, path: i.path }, after)).value
      }),

    /** Library → folder. */
    fetchFile: (h: AgentHandle, meta: WriteMeta, i: { fileId: FileId; version: number | null; path: string | null }) =>
      asAgent(h, async (call) => {
        const { desk, step, still } = call
        await repoFor(call, meta, 'there')
        const file = deps.files.project.read(
          still(),
          { fileId: i.fileId, ...(i.version === null ? {} : { version: i.version }) },
          { maxBytes: Number.MAX_SAFE_INTEGER },
        )
        const { value } = await step('put_start', {
          project: desk.projectId,
          path: i.path ?? `files/${file.name}`,
          size: file.size,
        })
        try {
          for await (const piece of file.stream()) await step('put_piece', value, piece)
          return { path: (await step('put_end', value)).value.path, size: file.size }
        } catch (e) {
          await quietly(ask('drop_transfer', value))
          throw e
        }
      }),

    /** Folder → library, as an ordinary upload: it is in the history and can be brought back. */
    saveFile: (
      h: AgentHandle,
      meta: WriteMeta,
      i: { path: string; folder: string; name: string | null; reason: string },
    ) =>
      asAgent(h, async (call) => {
        const { desk, step, still } = call
        await repoFor(call, meta, 'there')
        const { value } = await step('take_start', { project: desk.projectId, path: i.path })
        let last = false
        try {
          const name = i.name ?? cleanName(basename(value.path))
          const fileId = await receiveFile(deps, still(), meta, {
            folder: i.folder,
            name,
            size: value.size,
            reason: i.reason,
            still,
            async next() {
              if (last) return null
              const piece = await step('take_piece', { transfer: value.transfer })
              last = piece.value.last
              return piece.body
            },
          })
          return { fileId, folder: i.folder, name, size: value.size }
        } finally {
          if (!last) await quietly(ask('drop_transfer', { transfer: value.transfer }))
        }
      }),
  }

  // ——— What a person may do ———

  const personOf = (h: Handle): UserId => {
    const { actor } = h.session
    return actor.kind === 'human' ? actor.userId : fail.notFound()
  }
  function logged(projectId: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => boolean): boolean {
    const done = aina.withEventIf(projectId, eventRecord(meta, 0, detail), fn)
    writeDown()
    return done
  }

  const personSide = {
    /** Clears the packages of a project, whenever it was last used (docs/decisions/74-terminal-space.md). null: still at it. */
    async clear(h: Handle<'manage'>): Promise<{ cleared: number | null }> {
      if (h.role !== 'owner') return fail.notFound()
      personOf(h)
      const { value } = await askFor('clear', { project: h.project.id })
      return value.busy ? fail.notAllowed(text.terminal.inUse) : { cleared: value.bytes }
    },

    /** No more than `state` and the live view show this person: what developers see, and their own shell. */
    async preview(h: Handle, have: string | null): Promise<TerminalPreview> {
      const developer = () => {
        const now = openedAgain(h)
        return atLeast(now.role, 'develop') ? now : fail.notFound()
      }
      developer()
      const userId = personOf(h)
      const desk = deskOf(h.project.id)
      if ((await check()) || !link) return noPreview
      await load(desk)
      developer()
      const last = [...desk.commands.values()]
        .reverse()
        .find(({ info, tag }) => info.written > 0 && (info.kind !== 'shell' || tag.user === userId))
      if (!last) return noPreview
      const { id, kind, text: command, written } = last.info
      const mark = `${id}:${written}`
      if (mark === have) return { unchanged: true, mark }
      const pieces: Buffer[] = []
      let cut = written > previewBytes
      for (let at = Math.max(0, written - previewBytes); at < written; ) {
        const got = await link
          .ask('output', { project: desk.projectId, id, from: at, max: previewBytes })
          .catch(() => null)
        if (!got) return noPreview
        // What came between is gone, so nothing before it belongs here.
        if (got.value.from > at) {
          pieces.length = 0
          cut = true
        }
        if (got.body.length === 0) break
        pieces.push(got.body)
        at = got.value.from + got.body.length
      }
      developer()
      const said = lastLines(Buffer.concat(pieces).toString(), cut)
      const asked = kind === 'command' ? [`$ ${command.split('\n')[0]?.slice(0, 120)}`] : []
      return { unchanged: false, mark, lines: [...asked, ...said.slice(asked.length - 8)] }
    },

    state,

    async openShell(h: Handle<'write', 'develop'>, meta: WriteMeta, size: { cols: number; rows: number }) {
      const userId = personOf(h)
      const desk = deskOf(h.project.id)
      const problem = await check()
      if (problem) fail.notAllowed(text.terminal.notReady[problem])
      await load(desk)
      // Without its place in the tree nobody would see it, and it would be stopped at once.
      if (!terminalNode(openedAgain(h))) fail.notAllowed(text.terminal.rules.noNodeForPeople)
      const who = { project: desk.projectId, tag: tagFor(h, meta, userId, null), author: authorOf(userId, null) }
      const head = await deps.repo(h)
      if (head !== undefined) {
        await link?.ask('checkout', { ...who, head, ...readRules(desk.projectId) }).catch((e) => {
          // The shell is part of everything that was stopped. Without the repo for another reason they still
          // get it, and see in there what is wrong.
          if (e instanceof ProgramFailure && e.code === 'stopped') fail.notAllowed(text.terminal.failures.stopped)
        })
      }
      const { value } = await askFor('shell', {
        ...who,
        ...readRules(desk.projectId),
        ...size,
      })
      note(desk.projectId, eventRecord(meta, 0, { change: 'terminal_shell', open: true, seconds: null }))
      // If they no longer may, `sweep` ends it.
      openedAgain(h)
      return { id: value.id }
    },

    /** One command or shell, or everything of the project. */
    async stop(h: Handle<'write', 'develop'>, id: string | null) {
      personOf(h)
      const desk = deskOf(h.project.id)
      if (id === null) await askFor('stop_project', { project: desk.projectId })
      else await askFor('stop', { project: desk.projectId, id })
      return {}
    },

    pause(h: Handle, meta: WriteMeta, i: { agentId: AgentId; paused: boolean }) {
      const userId = personOf(h)
      const agent = aina.agent(i.agentId)
      const projectId = h.project.id
      if (!agent || (agent.owner !== userId && h.role !== 'owner')) return fail.notFound()
      if (!gate.holds(anyToken(agent), projectId, 'develop')) return fail.notFound()
      if (aina.terminal.paused(agent.id, projectId) !== i.paused) {
        const detail = { change: 'terminal_paused', agentId: agent.id, name: agent.name, paused: i.paused } as const
        logged(projectId, meta, detail, () => {
          aina.terminal.setPaused(agent.id, projectId, i.paused)
          return true
        })
        changed(deskOf(projectId))
      }
      return {}
    },

    async setSite(h: Handle<'write', 'owner'>, meta: WriteMeta, i: { site: string; allowed: boolean }) {
      const userId = personOf(h)
      const projectId = h.project.id
      const site = readSite(i.site)
      if (!site) return fail.invalid([{ path: 'site', message: text.terminal.rules.badSite }])
      if (i.allowed && aina.terminal.sites(projectId).length >= terminalPolicy.maxSites) {
        return fail.notAllowed(text.terminal.rules.tooManySites(terminalPolicy.maxSites))
      }
      const detail = { change: 'terminal_reach', what: site, allowed: i.allowed } as const
      if (logged(projectId, meta, detail, () => aina.terminal.setSite(projectId, site, i.allowed, userId))) {
        await rulesChanged(deskOf(projectId))
      }
      return { site }
    },

    async setAddress(h: Handle<'write', 'owner'>, meta: WriteMeta, i: { addressId: AddressId; allowed: boolean }) {
      const userId = personOf(h)
      const projectId = h.project.id
      const address = aina.addresses.all().find((a) => a.id === i.addressId && a.terminal) ?? fail.notFound()
      const what = address.ports.length ? `${address.host}:${address.ports.join(',')}` : address.host
      const detail = { change: 'terminal_reach', what, allowed: i.allowed } as const
      if (logged(projectId, meta, detail, () => aina.terminal.setAddress(projectId, address.id, i.allowed, userId))) {
        await rulesChanged(deskOf(projectId))
      }
      return {}
    },
  }

  const account = {
    /** For the badges in the tree: where agents run something right now. */
    overview(session: Session) {
      if (session.actor.kind !== 'human') return fail.notFound()
      const seen = deps.faces.of(session)
      return {
        /** Whether this Aina has a terminal at all. One that is only out of reach for a while still counts. */
        offered: link !== null && !isOff(),
        projects: gate.readable(session).flatMap((h) => {
          const { running } = outline(desks.get(h.project.id), seen)
          return running.length ? [{ projectId: h.project.id, nodeId: terminalNode(h)?.id ?? null, running }] : []
        }),
      }
    },

    /** null when it can be used. */
    notReady: check,

    async status(): Promise<{
      problem: string | null
      detail: string
      kind: 'linux' | 'macos' | null
      limits: Limits | null
      running: number
      /** What the program's own environment says of its settings. null until it was reached. */
      given: GivenSettings | null
    }> {
      const problem = await check()
      return {
        problem: problem && text.terminal.notReady[problem],
        detail: problem ? (known?.detail ?? '') : '',
        kind: problem ? null : (known?.kind ?? null),
        limits: problem ? null : (known?.limits ?? null),
        running: running(),
        given: known?.given ?? null,
      }
    },
  }

  // ——— Watching live ———

  /**
   * Sends what a viewer has not seen, as long as less than a frame's worth is not on the screen yet. So a
   * small piece never waits for the one before it to get there and back, and less than two full frames pile up.
   */
  function pump(desk: Desk, v: Viewer) {
    void nextPiece(desk, v).catch((e) => report('showing output', e))
  }
  async function nextPiece(desk: Desk, v: Viewer) {
    const w = v.watching
    if (!w) return
    if (w.asking || w.undrawn.reduce((sum, size) => sum + size, 0) >= terminalPolicy.frameBytes) {
      w.more = true
      return
    }
    w.asking = true
    w.more = false
    // Old and new never share a frame.
    const old = w.old !== null && w.at < w.old ? w.old - w.at : null
    const max = Math.min(terminalPolicy.frameBytes, old ?? terminalPolicy.frameBytes)
    const got = await ask('output', { project: desk.projectId, id: w.id, from: w.at, max }).catch(() => null)
    w.asking = false
    if (v.watching !== w || !desk.viewers.has(v) || !v.holds()) return
    if (!got) {
      // Not again at once: with the next output, or the next frame drawn.
      w.more = true
      return
    }
    w.old ??= got.value.written
    if (got.body.length > 0) {
      v.sink.show({ id: w.id, from: got.value.from, gap: got.value.from > w.at, old: got.value.from < w.old }, got.body)
      w.undrawn.push(got.body.length)
      w.at = got.value.from + got.body.length
      w.more ||= w.at < got.value.written
    }
    if (w.more) pump(desk, v)
  }

  /** null when this session may not: not a person, or no such project for them. */
  function live(session: Session, projectId: ProjectId, sink: TerminalSink) {
    const { actor } = session
    const grantee = granteeOf(session)
    const roleOf = (s: Session) => {
      const h = gate.open(s, projectId, { mode: 'read', role: 'view' })
      return h.ok ? h.value.role : null
    }
    const role = roleOf(session)
    if (actor.kind !== 'human' || !grantee || !role) return null
    const desk = deskOf(projectId)
    const developer = atLeast(role, 'develop')
    const holds = () => {
      const s = deps.resume(grantee)
      const now = s && roleOf(s)
      return now !== null && atLeast(now, 'develop') === developer
    }
    const v: Viewer = { sink, session, grantee, developer, watching: null, telling: false, holds }
    desk.viewers.add(v)
    void check()
      .then((problem) => (problem ? undefined : load(desk)))
      .then(() => changed(desk))
    void told()
    const own = (id: string) => {
      const c = desk.commands.get(id)
      return c?.info.kind === 'shell' && c.tag.user === actor.userId
    }
    const mayWatch = (id: string) => v.developer && (desk.commands.get(id)?.info.kind === 'command' || own(id))
    return {
      command(c: TerminalCommand) {
        if (!holds()) return
        switch (c.type) {
          case 'watch':
            v.watching =
              c.id && mayWatch(c.id) ? { id: c.id, at: 0, old: null, asking: false, more: false, undrawn: [] } : null
            pump(desk, v)
            return
          case 'drawn':
            if (v.watching?.undrawn.shift() !== undefined && v.watching.more) pump(desk, v)
            return
          case 'input':
            if (v.developer && own(c.id)) {
              void quietly(link?.ask('input', { project: projectId, id: c.id }, Buffer.from(c.data)))
            }
            return
          case 'resize':
            if (v.developer && own(c.id)) {
              void quietly(link?.ask('resize', { project: projectId, id: c.id, cols: c.cols, rows: c.rows }))
            }
            return
        }
      },
      holds,
      close() {
        desk.viewers.delete(v)
        void told()
      },
    }
  }
  /** Which projects someone looks at: those are not idle. */
  async function told() {
    if (!link?.connected) return
    const projects = [...desks.values()].filter((d) => d.viewers.size > 0).map((d) => d.projectId)
    await quietly(link.ask('watched', { projects }))
  }

  // ——— Keeping up with who may ———

  /** Access, tokens and logins end elsewhere, in many ways; this asks again instead of being told. */
  function sweep() {
    if ((unwritten.size || unmoved) && Date.now() >= retryAt) writeDown()
    for (const desk of desks.values()) safely('looking after what runs', () => tend(desk))
  }
  function tend(desk: Desk) {
    const { projectId } = desk
    const running = runningOf(desk)
    // Memory in use with nothing running is what a command left behind on purpose.
    if (running.length || desk.usage.memoryMb > 0) {
      const project = aina.project(projectId)
      // What nobody can see, nobody can stop.
      if (!project || project.lifecycle === 'retired' || !gate.hasNode(projectId, 'terminal')) {
        void quietly(link?.ask('stop_project', { project: projectId }))
        return
      }
    }
    for (const { info, tag } of running) {
      const login = tag.grantee === null || deps.resume(tag.grantee) !== null
      if (login && gate.holds(partyOf(tag), projectId, 'develop')) continue
      void quietly(link?.ask('stop', { project: projectId, id: info.id }))
    }
    if ((desk.viewers.size || running.length) && !desk.loaded) {
      void check().then(async (problem) => {
        if (problem || desk.loaded) return
        await load(desk)
        changed(desk)
      })
    }
  }
  const timer = link ? setInterval(sweep, deps.sweepMs ?? 1000) : null
  timer?.unref()

  /** From here on nothing asks the databases anything: no viewer is told and no end is written down. */
  function leave() {
    if (timer) clearInterval(timer)
    why = 'closed'
    dev.allGone()
    for (const desk of desks.values()) {
      for (const v of [...desk.viewers]) v.sink.end('closing')
      desk.viewers.clear()
    }
    desks.clear()
  }

  return {
    /** In how many places something runs, without asking the program. */
    running,
    project: {
      agent: agentSide,
      person: personSide,
      /** Whether commands can be run on this Aina at all. */
      ready: async () => (await check()) === null,
    },
    /** What the project's working folder takes on the disk. null: the program cannot say now. */
    async folderBytes(projectId: ProjectId): Promise<number | null> {
      // No folder is nothing, whatever the program is doing.
      if (!deps.hasFolder(projectId)) return 0
      const problem = await check()
      if (!link || isShut() || problem === 'no_program') return null
      // A program too old to know the question answers with a failure, like one that is gone.
      return link.ask('folder_size', { project: projectId }).then(
        (a) => a.value.bytes,
        () => null,
      )
    },
    /** How much of it is packages that come back by themselves. A program too old to clear any has none. */
    async clearableBytes(projectId: ProjectId): Promise<number> {
      if (!deps.hasFolder(projectId) || !link || isShut() || (await check())) return 0
      return link.ask('clearable', { project: projectId }).then(
        (a) => a.value.bytes,
        () => 0,
      )
    },
    account,
    live,
    dev,
    /** There is no program here, nor a way to start one. */
    absent: link === null,
    settingsChanged,
    /** An admin changed what is open inside the network: connections it no longer covers end now. */
    async addressesChanged() {
      await Promise.all([...desks.values()].map(rulesChanged)).catch((e) => report('changed addresses', e))
    },
    /** Reaches the program when it is there, and what that brings with it. */
    async tidy() {
      await check()
      await tidied
    },
    /**
     * The project was deleted: what runs in it ends, and its working folder goes. Only the program can delete
     * that: the files are another system user's, and what still runs there could lead aina astray. While it is
     * away, or cannot end what runs, the folder stays, and this is asked again. Switched off, it is reached for
     * this alone: deleting runs no command.
     */
    async forget(projectId: ProjectId) {
      const desk = desks.get(projectId)
      for (const v of [...(desk?.viewers ?? [])]) v.sink.end('not_allowed')
      desk?.viewers.clear()
      dev.forget(projectId)
      const clear = async () => {
        await link?.ask('keep', { projects: aina.projectSummaries().map((p) => p.id) })
      }
      const problem = await check()
      if (!problem) await clear()
      else if (problem === 'off' && deps.hasFolder(projectId)) await whileOff(clear)
      desks.delete(projectId)
    },
    /** Whether this aina has a terminal program, reachable now or not. */
    exists: link !== null,
    /** Ends every command and waits for that, so their ends are still written down. Before `close`. */
    async stop() {
      if (timer) clearInterval(timer)
      if (link) await endAll(link)
      if (unwritten.size || unmoved) writeDown()
      leave()
      await link?.stop()
    },
    close() {
      leave()
      void link?.stop()
    },
  }
}

const terminalNode = (h: Handle) =>
  h
    .view()
    .nodes()
    .find((n) => n.kind === 'terminal')

/** Reading another encoding as UTF-8 loses what it held, and writing that back would lose it for good. */
function textIn(path: string, bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return fail.notAllowed(text.terminal.rules.notUtf8(path))
  }
}

/** By how the file begins, not by its name. */
function pictureOf(bytes: Buffer): Picture['mime'] | null {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  return null
}

export type Terminal = ReturnType<typeof createTerminal>
/** The terminal as one person sees it. */
export type TerminalDesk = Awaited<ReturnType<Terminal['project']['person']['state']>>
export type FrameHead = Parameters<TerminalSink['show']>[0]
