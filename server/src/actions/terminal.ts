/**
 * aina's side of the terminal: who may run what in which project, what its commands may reach, and what
 * people are shown. The terminal program (server/src/terminal/) does as it is told and knows none of this.
 *
 * A terminal belongs to a project, not to a person: whoever may develop in the project sees every command.
 * Agents run commands; a person types in a shell of their own. Anyone else in the project learns only that
 * something is running.
 */
import { basename } from 'node:path/posix'
import type { WriteMeta } from '../changes/committer'
import { atLeast } from '../core/access'
import { type Grantee, granteeOf, type Party, type Session } from '../core/actor'
import type { ChangeDetail } from '../core/change'
import { fail } from '../core/errors'
import { cleanName } from '../core/filename'
import {
  type AddressId,
  type AgentId,
  type ChangeId,
  type FileId,
  newId,
  type ProjectId,
  type UserId,
} from '../core/ids'
import { Picture } from '../core/picture'
import { type Refusal, readSite, siteCovers } from '../core/reach'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import { isGone } from '../programs/link'
import { ProgramFailure } from '../programs/wire'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import type { Answer, Link } from '../terminal/link'
import type {
  CommandInfo,
  FailureCode,
  Limits,
  Problem,
  RequestName,
  Requests,
  Rules,
  TerminalEvent,
  Usage,
} from '../terminal/protocol'
import type { Files } from './files'
import { type FinishUpload, receiveFile } from './receiving'
import { eventRecord } from './services'
import { cleanOutput, shortened } from './terminal-output'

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
} as const

export type TerminalNotReady = 'off' | 'no_program' | 'closed' | Problem

/** What aina tells the program about a command, to get back with it: also after aina was restarted. */
type Tag = {
  readonly meta: WriteMeta
  readonly change: ChangeId
  readonly user: UserId
  readonly agent: AgentId | null
  readonly grantee: Grantee | null
}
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
  /** The program was asked what it has of this project, since it was last connected. */
  loaded: Promise<void> | null
}

export type TerminalSink = {
  tell(message: object): void
  /** Bytes a command wrote. `gap`: what came between the last frame and this one is gone. */
  show(head: { readonly id: string; readonly from: number; readonly gap: boolean }, bytes: Uint8Array): void
  end(): void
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
  watching: { readonly id: string; at: number; busy: boolean; more: boolean } | null
  telling: boolean
}

export type TerminalDeps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly gate: Gate
  readonly files: Files
  readonly finishUpload: FinishUpload
  readonly resume: (grantee: Grantee) => Session | null
  readonly connect: (onEvent: (e: TerminalEvent) => void, onClose: () => void) => Link | 'off'
}

const tellMs = 100
const isRunning = (c: Command) => c.info.end === null
const secondsOf = ({ startedAt, end }: CommandInfo) =>
  Math.round((Date.parse(end?.at ?? new Date().toISOString()) - Date.parse(startedAt)) / 100) / 10

export function createTerminal(deps: TerminalDeps) {
  const { aina, gate } = deps
  const desks = new Map<ProjectId, Desk>()
  const reached = deps.connect(onEvent, onClose)
  const link = reached === 'off' ? null : reached
  let why: TerminalNotReady | null = link ? null : 'off'
  let known: Requests['hello']['out'] | null = null
  let asked = 0

  // ——— The program ———

  async function check(): Promise<TerminalNotReady | null> {
    if (!link || why === 'closed') return why
    if (known && link.connected) return why
    if (why !== null && Date.now() - asked < 5_000) return why
    asked = Date.now()
    try {
      known = (await link.ask('hello', {})).value
      why = known.problem
      void told()
      if (!why) tidied = tidy(link)
    } catch {
      known = null
      why = 'no_program'
    }
    return why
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
  async function ask<N extends RequestName>(name: N, input: Requests[N]['in'], body?: Uint8Array): Promise<Answer<N>> {
    const problem = await check()
    if (!link || problem) return fail.notAllowed(text.terminal.notReady[problem ?? 'off'])
    try {
      return await link.ask(name, input, body)
    } catch (e) {
      if (!(e instanceof ProgramFailure)) throw e
      if (isGone(e)) known = null
      const said = text.terminal.failures[e.code as FailureCode]
      return fail.notAllowed(typeof said === 'function' ? said(e.detail) : said)
    }
  }
  const quietly = async (p: Promise<unknown> | undefined) => {
    await p?.catch(() => undefined)
  }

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
        loaded: null,
      }
      desks.set(projectId, desk)
    }
    return desk
  }

  /** What the program still has of a project, from before aina or its connection came back. */
  function load(desk: Desk): Promise<void> {
    desk.loaded ??= (async () => {
      const { value } = await ask('list', { project: desk.projectId })
      desk.commands.clear()
      for (const info of value.commands) take(desk, info)
      desk.usage = value.usage
    })().catch(() => {
      desk.loaded = null
    })
    return desk.loaded
  }

  function take(desk: Desk, info: CommandInfo) {
    const command: Command = { info, tag: JSON.parse(info.tag) as Tag }
    desk.commands.set(info.id, command)
    if (!info.end) return
    record(desk, command)
    const ended = [...desk.commands.values()].filter((c) => !isRunning(c))
    for (const { info: old } of ended.slice(0, Math.max(0, ended.length - terminalPolicy.kept))) {
      desk.commands.delete(old.id)
      for (const key of desk.read.keys()) if (key.endsWith(`:${old.id}`)) desk.read.delete(key)
    }
  }

  /** The change's id was made when the command started, so writing it again after a restart adds nothing. */
  function record(desk: Desk, { info, tag }: Command) {
    if (!info.end || why === 'closed' || !aina.project(desk.projectId)) return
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
    aina.withEvent(desk.projectId, { ...eventRecord(tag.meta, 0, detail), id: tag.change, at: info.end.at }, () => {})
    deps.stores.drainEvents()
  }

  function onEvent(e: TerminalEvent) {
    const desk = desks.get(e.value.project as ProjectId)
    if (!desk) return
    switch (e.event) {
      case 'output':
        for (const v of desk.viewers) if (v.watching?.id === e.value.id) void pump(desk, v)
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
  function onClose() {
    known = null
    for (const desk of desks.values()) {
      desk.loaded = null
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
  const outline = (desk: Desk | undefined) => ({
    running: [...new Set(runningOf(desk).flatMap((c) => (c.tag.agent ? [nameOf(c.tag)] : [])))],
  })

  async function state(h: Handle) {
    const { actor } = h.session
    if (actor.kind !== 'human') return fail.notFound()
    const desk = deskOf(h.project.id)
    const problem = await check()
    if (!problem) await load(desk)
    return shown(h, actor.userId, desk, problem)
  }

  function shown(h: Handle, userId: UserId, desk: Desk, problem: TerminalNotReady | null) {
    const base = {
      problem: problem && text.terminal.notReady[problem],
      kind: known?.kind ?? null,
      ...outline(desk),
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
              agentId: tag.agent,
              reason: tag.meta.reason,
              startedAt: info.startedAt,
              end: info.end,
            },
          ]
        }),
        otherShells: runningOf(desk).filter((c) => c.info.kind === 'shell' && c.tag.user !== userId).length,
        usage: desk.usage,
        limits: known?.limits ?? null,
        agents: aina.agentGrants(desk.projectId).flatMap(({ agent }) =>
          gate.holds(
            { kind: 'agent', agentId: agent.id, owner: agent.owner, tokenProjects: 'all' },
            desk.projectId,
            'develop',
          )
            ? [
                {
                  agentId: agent.id,
                  name: agent.name,
                  owner: agent.owner === userId ? null : (aina.user(agent.owner)?.name ?? ''),
                  paused: aina.terminal.paused(agent.id, desk.projectId),
                  mayPause: owner || agent.owner === userId,
                },
              ]
            : [],
        ),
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
        if (!desk.viewers.has(v)) return
        const session = deps.resume(v.grantee)
        const h = session && gate.open(session, desk.projectId, { mode: 'read', role: 'view' })
        if (!session || !h?.ok || session.actor.kind !== 'human') return v.sink.end()
        v.sink.tell({ type: 'state', state: shown(h.value, session.actor.userId, desk, why) })
      }, tellMs).unref()
    }
  }

  // ——— What an agent may do ———

  const partyOf = (tag: Tag): Party =>
    tag.agent
      ? { kind: 'agent', agentId: tag.agent, owner: tag.user, tokenProjects: 'all' }
      : { kind: 'human', userId: tag.user }

  /** Refuses unless this agent may use this project's terminal this very moment. */
  function agentOf(h: Handle): { agentId: AgentId; owner: UserId; desk: Desk } {
    const { actor } = h.session
    if (actor.kind !== 'agent') return fail.notFound()
    if (aina.terminal.paused(actor.agentId, h.project.id)) fail.notAllowed(text.terminal.rules.paused)
    if (!terminalNode(h)) fail.notAllowed(text.terminal.rules.noNode)
    return { agentId: actor.agentId, owner: actor.owner, desk: deskOf(h.project.id) }
  }

  const tagFor = (h: Handle, meta: WriteMeta, user: UserId, agent: AgentId | null): string => {
    const tag: Tag = { meta, change: newId.change(), user, agent, grantee: granteeOf(h.session) }
    return JSON.stringify(tag)
  }

  /** What this agent has not read yet of a command, in a form that costs little to read. */
  async function report(desk: Desk, agentId: AgentId, info: CommandInfo, all: boolean) {
    const key = `${agentId}:${info.id}`
    const from = all ? 0 : (desk.read.get(key) ?? 0)
    const pieces: Buffer[] = []
    let lost = false
    let at = from
    while (at < info.written) {
      const { value, body } = await ask('output', { project: desk.projectId, id: info.id, from: at, max: 1024 * 1024 })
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
    async run(
      h: Handle<'write', 'develop'>,
      meta: WriteMeta,
      i: { command: string; wait: number; minutes: number | null },
    ) {
      const { agentId, owner, desk } = agentOf(h)
      const problem = await check()
      if (problem) fail.notAllowed(text.terminal.notReady[problem])
      await load(desk)
      agentOf(h)
      const { value: started } = await ask('run', {
        project: desk.projectId,
        text: i.command,
        tag: tagFor(h, meta, owner, agentId),
        minutes: i.minutes,
        ...readRules(desk.projectId),
      })
      const { value: info } = await ask('wait', { project: desk.projectId, id: started.id, ms: i.wait * 1000 })
      return report(desk, agentId, info, true)
    },

    async check(h: Handle<'write', 'develop'>, i: { id: string; wait: number; stop: boolean; all: boolean }) {
      const { agentId, desk } = agentOf(h)
      const problem = await check()
      if (problem) fail.notAllowed(text.terminal.notReady[problem])
      await load(desk)
      const command = desk.commands.get(i.id)
      // Another person's shell is not there for an agent, whatever id it guesses.
      if (!command || command.info.kind === 'shell') return fail.notAllowed(text.terminal.failures.unknown_command)
      if (i.stop && command.tag.agent !== agentId) return fail.notAllowed(text.terminal.rules.notYours)
      const at = { project: desk.projectId, id: i.id }
      const { value: info } = i.stop ? await ask('stop', at) : await ask('wait', { ...at, ms: i.wait * 1000 })
      return report(desk, agentId, info, i.all)
    },

    async readFile(h: Handle<'write', 'develop'>, i: { path: string; line: number; lines: number }) {
      const { desk } = agentOf(h)
      const max = terminalPolicy.maxTextBytes
      const { value, body } = await ask('read_file', { project: desk.projectId, path: i.path, offset: 0, max })
      const mime = pictureOf(body)
      if (mime && value.size <= max) return new Picture(mime, body)
      if (body.subarray(0, 8192).includes(0)) return fail.notAllowed(text.terminal.rules.notText(value.path))
      if (value.size > max) return fail.notAllowed(text.terminal.rules.tooLong(value.path))
      const lines = body.toString().split('\n')
      if (lines.at(-1) === '') lines.pop()
      const wanted = lines.slice(i.line - 1, i.line - 1 + i.lines)
      const given: string[] = []
      let room: number = terminalPolicy.readChars
      for (const l of wanted) {
        room -= l.length + 1
        if (room < 0 && given.length) break
        given.push(l)
      }
      const next = i.line + given.length
      return {
        path: value.path,
        text: given.join('\n').slice(0, terminalPolicy.readChars),
        ...(next <= lines.length ? { next, lines: lines.length } : {}),
      }
    },

    async writeFile(
      h: Handle<'write', 'develop'>,
      i: { path: string } & ({ content: string } | { find: string; replace: string; all: boolean }),
    ) {
      const { desk } = agentOf(h)
      const project = desk.projectId
      let content: string
      if ('content' in i) content = i.content
      else {
        const max = terminalPolicy.maxTextBytes
        const { value, body } = await ask('read_file', { project, path: i.path, offset: 0, max })
        if (value.size > max) return fail.notAllowed(text.terminal.rules.tooLong(value.path))
        const before = body.toString()
        const times = before.split(i.find).length - 1
        if (times === 0) return fail.notAllowed(text.terminal.rules.notFound(value.path))
        if (times > 1 && !i.all) return fail.notAllowed(text.terminal.rules.foundMany(times))
        content = before.replaceAll(i.find, () => i.replace)
      }
      agentOf(h)
      const { value } = await ask('write_file', { project, path: i.path }, Buffer.from(content))
      return value
    },

    /** Library → folder. */
    async fetchFile(h: Handle<'write', 'develop'>, i: { fileId: FileId; version: number | null; path: string | null }) {
      const { desk } = agentOf(h)
      const file = deps.files.project.read(
        h,
        { fileId: i.fileId, ...(i.version === null ? {} : { version: i.version }) },
        { maxBytes: Number.MAX_SAFE_INTEGER },
      )
      const { value } = await ask('put_start', {
        project: desk.projectId,
        path: i.path ?? `files/${file.name}`,
        size: file.size,
      })
      try {
        for await (const piece of file.stream()) await ask('put_piece', value, piece)
        return { path: (await ask('put_end', value)).value.path, size: file.size }
      } catch (e) {
        await quietly(ask('drop_transfer', value))
        throw e
      }
    },

    /** Folder → library, as an ordinary upload: it is in the history and can be brought back. */
    async saveFile(
      h: Handle<'write', 'develop'>,
      meta: WriteMeta,
      i: { path: string; folder: string; name: string | null; reason: string },
    ) {
      const { desk } = agentOf(h)
      const { value } = await ask('take_start', { project: desk.projectId, path: i.path })
      let last = false
      try {
        const name = i.name ?? cleanName(basename(value.path))
        const fileId = await receiveFile(deps, h, meta, {
          folder: i.folder,
          name,
          size: value.size,
          reason: i.reason,
          async next() {
            if (last) return null
            const piece = await ask('take_piece', { transfer: value.transfer })
            last = piece.value.last
            return piece.body
          },
        })
        return { fileId, folder: i.folder, name, size: value.size }
      } finally {
        if (!last) await quietly(ask('drop_transfer', { transfer: value.transfer }))
      }
    },
  }

  // ——— What a person may do ———

  const personOf = (h: Handle): UserId => {
    const { actor } = h.session
    return actor.kind === 'human' ? actor.userId : fail.notFound()
  }
  function logged(projectId: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => boolean): boolean {
    const done = aina.withEventIf(projectId, eventRecord(meta, 0, detail), fn)
    deps.stores.drainEvents()
    return done
  }

  const personSide = {
    state,

    async openShell(h: Handle<'write', 'develop'>, meta: WriteMeta, size: { cols: number; rows: number }) {
      const userId = personOf(h)
      const desk = deskOf(h.project.id)
      const problem = await check()
      if (problem) fail.notAllowed(text.terminal.notReady[problem])
      await load(desk)
      const { value } = await ask('shell', {
        project: desk.projectId,
        tag: tagFor(h, meta, userId, null),
        ...readRules(desk.projectId),
        ...size,
      })
      logged(desk.projectId, meta, { change: 'terminal_shell', open: true, seconds: null }, () => true)
      return { id: value.id }
    },

    /** One command or shell, or everything of the project. */
    async stop(h: Handle<'write', 'develop'>, id: string | null) {
      personOf(h)
      const desk = deskOf(h.project.id)
      if (id === null) await ask('stop_project', { project: desk.projectId })
      else await ask('stop', { project: desk.projectId, id })
      return {}
    },

    pause(h: Handle, meta: WriteMeta, i: { agentId: AgentId; paused: boolean }) {
      const userId = personOf(h)
      const agent = aina.agent(i.agentId)
      const projectId = h.project.id
      if (!agent || agent.revoked || (agent.owner !== userId && h.role !== 'owner')) return fail.notFound()
      if (aina.grant({ agent: agent.id }, projectId) === null) return fail.notFound()
      if (aina.terminal.paused(agent.id, projectId) !== i.paused) {
        const detail = { change: 'terminal_paused', agentId: agent.id, name: agent.name, paused: i.paused } as const
        logged(projectId, meta, detail, () => aina.terminal.setPaused(agent.id, projectId, i.paused))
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
      return {
        projects: gate.readable(session).flatMap((h) => {
          const { running } = outline(desks.get(h.project.id))
          return running.length ? [{ projectId: h.project.id, nodeId: terminalNode(h)?.id ?? null, running }] : []
        }),
      }
    },

    async status(): Promise<{
      problem: string | null
      detail: string
      kind: 'linux' | 'macos' | null
      limits: Limits | null
      running: number
    }> {
      const problem = await check()
      return {
        problem: problem && text.terminal.notReady[problem],
        detail: problem ? (known?.detail ?? '') : '',
        kind: problem ? null : (known?.kind ?? null),
        limits: problem ? null : (known?.limits ?? null),
        running: [...desks.values()].filter((d) => runningOf(d).length > 0).length,
      }
    },
  }

  // ——— Watching live ———

  /** Sends what a viewer has not seen, one piece at a time: the next only once the last is on the screen. */
  async function pump(desk: Desk, v: Viewer) {
    const w = v.watching
    if (!w) return
    if (w.busy) {
      w.more = true
      return
    }
    w.busy = true
    w.more = false
    const max = terminalPolicy.frameBytes
    const got = await ask('output', { project: desk.projectId, id: w.id, from: w.at, max }).catch(() => null)
    if (v.watching !== w || !desk.viewers.has(v)) return
    if (!got || got.body.length === 0) {
      w.busy = false
      if (got && w.more) void pump(desk, v)
      return
    }
    v.sink.show({ id: w.id, from: got.value.from, gap: got.value.from > w.at }, got.body)
    w.at = got.value.from + got.body.length
    w.more = w.at < got.value.written || w.more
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
    const v: Viewer = { sink, session, grantee, developer: atLeast(role, 'develop'), watching: null, telling: false }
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
        switch (c.type) {
          case 'watch':
            v.watching = c.id && mayWatch(c.id) ? { id: c.id, at: 0, busy: false, more: false } : null
            void pump(desk, v)
            return
          case 'drawn':
            if (!v.watching) return
            v.watching.busy = false
            if (v.watching.more) void pump(desk, v)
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
      /** Whether the login and the person's place in the project still are what they were. */
      holds(): boolean {
        const s = deps.resume(grantee)
        const now = s && roleOf(s)
        return now !== null && atLeast(now, 'develop') === v.developer
      },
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

  /** Grants, tokens and logins end elsewhere, in many ways; this asks again instead of being told. */
  function sweep() {
    for (const desk of desks.values()) {
      const project = aina.project(desk.projectId)
      const running = runningOf(desk)
      if (running.length && (!project || project.lifecycle === 'retired')) {
        void quietly(link?.ask('stop_project', { project: desk.projectId }))
        continue
      }
      for (const { info, tag } of running) {
        const login = tag.grantee === null || deps.resume(tag.grantee) !== null
        if (login && gate.holds(partyOf(tag), desk.projectId, 'develop')) continue
        void quietly(link?.ask('stop', { project: desk.projectId, id: info.id }))
      }
      if (desk.viewers.size && !desk.loaded) {
        void check().then(async (problem) => {
          if (problem || desk.loaded) return
          await load(desk)
          changed(desk)
        })
      }
    }
  }
  const timer = link ? setInterval(sweep, 1000) : null
  timer?.unref()

  /** From here on nothing asks the databases anything: no viewer is told and no end is written down. */
  function leave() {
    if (timer) clearInterval(timer)
    why = 'closed'
    for (const desk of desks.values()) {
      for (const v of [...desk.viewers]) v.sink.end()
      desk.viewers.clear()
    }
    desks.clear()
  }

  return {
    project: { agent: agentSide, person: personSide },
    account,
    live,
    /** An admin changed what is open inside the network: connections it no longer covers end now. */
    async addressesChanged() {
      await Promise.all([...desks.values()].map(rulesChanged))
    },
    /** Reaches the program when it is there, and what that brings with it. */
    async tidy() {
      await check()
      await tidied
    },
    /** Ends every command and waits for that, so their ends are still written down. Before `close`. */
    async stop() {
      if (timer) clearInterval(timer)
      if (link?.connected) {
        const open = [...desks.values()].filter((d) => runningOf(d).length > 0)
        await Promise.all(open.map((d) => quietly(link.ask('stop_project', { project: d.projectId }))))
      }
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
