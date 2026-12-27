/**
 * The terminal program: every project's commands and shells, each project in a place of its own, within
 * limits, behind one Unix socket. It answers one aina at a time, and when that connection ends everything
 * it runs ends with it. What commands wrote stays readable until the program itself ends.
 */
import { lstatSync, mkdirSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { devLimits } from '../core/dev-limits'
import { createRoom } from '../core/flow'
import type { Refusal } from '../core/reach'
import type { GivenSettings } from '../core/settings'
import { currentLanguage } from '../core/speaking'
import { terminalWords } from '../core/text-programs'
import { announcer, nothingTold, type Told } from '../programs/config'
import type { Lookup } from '../programs/dial'
import { createReach, insideName } from '../programs/reach'
import { type Handlers, serveProgram } from '../programs/serve'
import { type CheckedOut, checkedOut, checkoutScript } from './checkout'
import { createClearing, installMinutes } from './clearing'
import type { Live } from './config'
import { createDevClient, type DevClient, type DevLimits } from './dev'
import { type Door, gitSettings, npmSettings, openDoor } from './door'
import { answerBytes, type FileAnswer, type FileJob, readAnswer } from './files'
import { createOutput, type Output } from './output'
import {
  type Author,
  type CommandInfo,
  type EventName,
  type Events,
  type Limits,
  type Problem,
  type Requests,
  type Rules,
  type TerminalEvent,
  TerminalFailure,
  type Usage,
  type Why,
} from './protocol'
import { familyOf, kitPnpm, type OwnProcess, type Place, quoted, type Sandbox, signal } from './sandbox'

export type HostConfig = Omit<Lookup, 'realDns'> & {
  readonly socket: string
  readonly workspaces: string
  readonly runtime: string
  readonly kit: string | null
  readonly outputBytes: number
  /** Ended commands kept for each project. */
  readonly kept: number
  /** What the program's own environment says of the settings. */
  readonly given: GivenSettings
  /** The settings, with what aina told last. */
  readonly read: (told: Told) => Live
  readonly allowPrivate: readonly string[]
  /** What a refused connection reads. */
  readonly explain: (host: string, why: Refusal) => string
  readonly self: readonly string[]
  /** What a command's git reads once that command has ended. */
  readonly gitExpired: string
  /** What a command reads that wants more of npm than its packages. */
  readonly npmOnlyPackages: string
  /** How long the file helper may take for its answer, or for one piece. */
  readonly fileJobMs: number
  readonly mayOpen?: (address: string) => boolean
  /** Other than once a second: how often what runs is looked at, and what follows from that. */
  readonly lookMs?: number
  /** Other than what servers in development are held to. */
  readonly dev?: Partial<DevLimits>
  /** Other than the times after which packages nobody uses are cleared. */
  readonly clearing?: { readonly unusedMs: number; readonly sweepMs: number; readonly answerMs?: number }
}

type Command = {
  info: CommandInfo
  readonly output: Output
  readonly pid: number
  readonly write: (data: Uint8Array) => void
  readonly resize: (cols: number, rows: number) => void
  /** Set before it is ended from here, so its end can say why. */
  why: Why | null
  readonly ended: Promise<void>
}
/** What a file coming in was given. It counts until a measurement that began after its end. */
type Room = { readonly bytes: number; endedAt: number | null }
type Project = {
  readonly id: string
  rules: Rules
  /** Which of aina's readings those are. */
  rulesAt: number
  /** How often everything was told to stop. What was on its way in then must not start after it. */
  stops: number
  place: Promise<Place> | null
  door: Door | null
  dev: DevClient | null
  /** A key for each command that runs, to what aina noted about it (door.ts). */
  readonly keys: Map<string, { readonly tag: string; readonly say: (note: string) => void }>
  /** ~/app is there and has this commit; null: it is only known to be there; undefined: not even that. */
  current: string | null | undefined
  /** When ~/app last went forward. 0: never. */
  movedAt: number
  checkingOut: { readonly head: string | null; readonly done: Promise<CheckedOut> } | null
  /** The process that does it. */
  checkoutPid: number | null
  /** The limits when its place opened: it does not get less than that until the next time. */
  promised: Limits | null
  closing: Promise<void> | null
  readonly commands: Map<string, Command>
  /** Let in, and not yet among the commands. */
  readonly starting: Record<CommandInfo['kind'], number>
  /** Others on their way in or at work, for a file or for ~/app. */
  entering: number
  /** The file helpers that run now. */
  readonly helpers: Set<number>
  readonly rooms: Set<Room>
  usedAt: number
  watched: boolean
  usage: Usage
  disk: { readonly tookMs: number; readonly kb: number; readonly freeMb: number } | null
  measuring: Promise<void> | null
  /** When it was last tried, also in vain. */
  measuredAt: number
}
type Someone = { readonly tag: string; readonly author: Author }
type Input = Someone & {
  readonly text: string
  readonly minutes: number
  readonly size?: { cols: number; rows: number }
}
type Transfer = {
  readonly project: string
  readonly job: ReturnType<typeof Bun.spawn>
  readonly write: ((piece: Uint8Array) => Promise<void>) | null
  readonly read: (() => Promise<{ data: Buffer; last: boolean }>) | null
  readonly finish: () => Promise<Extract<FileAnswer, { ok: true }>>
  readonly room: Room | null
  usedAt: number
}

const noRules: Rules = { sites: [], opened: [] }
const eventMs = 16
const graceMs = 1_500
/** With the wait for a command after it, one call stays below the server's idleTimeout (main.ts). */
const checkoutMs = 40_000
/** Before aina stops waiting for an answer (programs/link.ts). */
const answerMs = 45_000
const prelude = 'umask 077\nexec 2>&1\n'

/** At once when it was quiet, so typing is echoed without delay, then at most once in `ms`. */
function atMostEvery(ms: number, run: () => void) {
  let waiting: { again: boolean } | null = null
  const now = () => {
    run()
    const mine = { again: false }
    waiting = mine
    setTimeout(() => {
      waiting = null
      if (mine.again) now()
    }, ms)
  }
  return () => {
    if (waiting) waiting.again = true
    else now()
  }
}

export const isProjectId = (id: string) => /^prj_[0-9A-Z]{26}$/.test(id)

export async function startHost(config: HostConfig, sandbox: Sandbox, log: (message: string) => void = console.error) {
  let live = config.read(nothingTold)
  const lookMs = config.lookMs ?? 1_000
  const projects = new Map<string, Project>()
  const transfers = new Map<string, Transfer>()
  const reach = createReach({ ...config, own: live.network.own, realDns: () => live.network.realDns })
  let doors = 0
  const broken: { problem: Problem; detail: string } | null = await sandbox.check()
  const problem = () => broken ?? (reach.knowsAina() ? null : { problem: 'no_address' as const, detail: '' })

  const announce = announcer(log, () => {
    const why = problem()
    return why
      ? `terminal program: not offered, ${why.problem} ${why.detail || terminalWords.notReady[why.problem]}`
      : 'terminal program ready'
  })

  const emit = <N extends EventName>(event: N, value: Events[N]) => server.emit({ event, value } as TerminalEvent)

  function projectOf(id: string): Project {
    if (!isProjectId(id)) throw new TerminalFailure('internal', 'project')
    let p = projects.get(id)
    if (!p) {
      p = {
        id,
        rules: noRules,
        rulesAt: 0,
        stops: 0,
        place: null,
        door: null,
        dev: null,
        keys: new Map(),
        current: undefined,
        movedAt: 0,
        checkingOut: null,
        checkoutPid: null,
        promised: null,
        closing: null,
        commands: new Map(),
        starting: { command: 0, shell: 0 },
        entering: 0,
        helpers: new Set(),
        rooms: new Set(),
        usedAt: Date.now(),
        watched: false,
        usage: { memoryMb: 0, diskMb: null },
        disk: null,
        measuring: null,
        measuredAt: Number.NEGATIVE_INFINITY,
      }
      projects.set(id, p)
    }
    return p
  }
  /** A lower limit does not end what was started under a higher one. */
  const most = (p: Project, what: 'memoryMb' | 'diskMb' | 'processes') =>
    Math.max(p.promised?.[what] ?? 0, live.limits[what])
  const failed = (p: Project) => (e: unknown) => log(`terminal ${p.id}: ${e instanceof Error ? e.message : String(e)}`)
  const running = (p: Project) => [...p.commands.values()].filter((c) => !c.info.end)
  const commandOf = (project: string, id: string): Command => {
    const c = projects.get(project)?.commands.get(id)
    if (!c) throw new TerminalFailure('unknown_command')
    return c
  }

  const clearing = createClearing({
    ...{ workspaces: config.workspaces, self: config.self, sandbox, log, times: config.clearing },
    pnpm: config.kit && join(kitPnpm(config.kit), 'pnpm'),
    free: (id) => {
      const p = projects.get(id)
      return isProjectId(id) && !problem() && (!p || (!p.place && !p.closing && !someoneIn(p)))
    },
    onCleared(id) {
      const p = projects.get(id)
      if (!p) return
      p.disk = null
      p.usage = { ...p.usage, diskMb: null }
      emit('usage', { project: id, ...p.usage })
    },
  })
  const someoneIn = (p: Project) => p.starting.command + p.starting.shell + p.entering > 0

  /** The project's place, opened when it is not. */
  async function placeOf(p: Project): Promise<Place> {
    const why = problem()
    if (why) throw new TerminalFailure('not_ready', why.problem)
    while (p.closing || clearing.runs(p.id)) {
      await p.closing
      await clearing.stop(p.id)
    }
    p.usedAt = Date.now()
    clearing.used(p.id, p.usedAt)
    if (!p.place) {
      p.promised = live.limits
      const door = openDoorOf(p)
      const opening = sandbox.open(
        p.id,
        {
          ...reach.lookup,
          inner: { host: insideName, socket: door.socket },
          policy: reach.policy({ sites: () => p.rules.sites, opened: () => p.rules.opened }),
          onRefused: ({ host, port }, why) => emit('refused', { project: p.id, host, port, why }),
          explain: ({ host }, why) => config.explain(host, why),
        },
        { processes: () => most(p, 'processes'), timeZone: live.timeZone },
      )
      p.place = opening
      opening.catch((e) => {
        failed(p)(e)
        door.close()
        if (p.place === opening) p.place = null
      })
    }
    return p.place.catch(() => {
      throw new TerminalFailure('not_ready', 'system')
    })
  }

  async function inPlace<T>(p: Project, work: (place: Place) => Promise<T>): Promise<T> {
    p.entering++
    try {
      return await work(await placeOf(p))
    } finally {
      p.entering--
    }
  }

  function openDoorOf(p: Project) {
    mkdirSync(config.runtime, { recursive: true })
    const socket = join(config.runtime, `d${++doors}.sock`)
    const door = openDoor({
      socket,
      tagOf: (key) => p.keys.get(key)?.tag ?? null,
      git: (request) => emit('git', { project: p.id, ...request }),
      npm: (request) => emit('npm', { project: p.id, ...request }),
      say: (key, note) => p.keys.get(key)?.say(note),
      expired: config.gitExpired,
      onlyPackages: config.npmOnlyPackages,
    })
    p.door = door
    return { socket, close: door.close }
  }
  const devRules: DevLimits = { ...devLimits, ...config.dev }
  const devRoom = createRoom(devRules.room)
  /** Looking at an app starts nothing: where nothing runs there is no server. */
  async function devOf(project: string): Promise<DevClient> {
    const p = projects.get(project)
    const place = p?.closing ? null : await p?.place?.catch(() => null)
    if (!p || !place || p.closing) throw new TerminalFailure('no_server')
    p.dev ??= createDevClient({
      ...place.dev,
      ...{ project, limits: devRules, room: devRoom, behind: server.behind },
      onSaid: (socket, data) => emit('dev_said', { project, socket, data }),
      onGone: (socket) => emit('dev_gone', { project, socket }),
    })
    return p.dev
  }
  const exchangeOf = (project: string, id: string) => {
    const door = projects.get(project)?.door
    if (!door) throw new TerminalFailure('unknown_transfer')
    return door.exchange(id)
  }

  /** For as long as something runs in someone's name: a key for its git, and what its shell is told first. */
  function inNameOf(p: Project, place: Place, id: string, { tag, author }: Someone, print: (text: string) => void) {
    const key = crypto.randomUUID()
    const settings = `${id}.git`
    const proxy = place.env.http_proxy ?? ''
    const said = new Set<string>()
    const packages = `${id}.npm`
    const told = {
      pnpm_config_npmrc_auth_file: place.script(packages, npmSettings(key, proxy)),
      GIT_CONFIG_SYSTEM: place.script(settings, gitSettings(key, proxy)),
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
    }
    p.keys.set(key, {
      tag,
      /** Once each: pnpm asks again for what it did not get. */
      say(note) {
        if (!said.has(note)) print(`\r\n[Aina] ${note}\r\n`)
        said.add(note)
      },
    })
    return {
      /** In the script and not in what the program is started with: that everyone on the machine can read. */
      exports: Object.entries(told)
        .map(([k, v]) => `export ${k}=${quoted(v)}\n`)
        .join(''),
      end() {
        p.keys.delete(key)
        p.door?.expire(key)
        place.dropScript(settings)
        place.dropScript(packages)
      },
    }
  }

  /** They hold from the moment this is called. The promise is for the connections they no longer cover. */
  async function setRules(p: Project, rules: Rules, at: number): Promise<void> {
    if (at < p.rulesAt) return
    const same = JSON.stringify(rules) === JSON.stringify(p.rules)
    p.rules = rules
    p.rulesAt = at
    if (same) return
    const place = await p.place?.catch(() => null)
    await place?.recheck().catch(failed(p))
  }

  async function closeProject(p: Project, why: Why) {
    if (why !== 'idle') p.stops++
    if (p.closing) return p.closing
    const place = p.place
    if (!place) return
    p.closing = (async () => {
      const open = running(p)
      for (const c of open) c.why ??= why
      for (const [id, t] of transfers) if (t.project === p.id) dropTransfer(id)
      const opened = await place.catch(() => null)
      p.keys.clear()
      if (opened && p.checkoutPid !== null) await endFamily(opened, p.checkoutPid)
      await opened?.close().catch(failed(p))
      p.door?.close()
      p.door = null
      p.dev?.closeAll()
      p.dev = null
      await Promise.all(open.map((c) => c.ended))
      p.place = null
      p.promised = null
      p.usage = { ...p.usage, memoryMb: 0 }
      clearing.used(p.id, p.usedAt, true)
      emit('usage', { project: p.id, ...p.usage })
    })().finally(() => {
      p.closing = null
    })
    return p.closing
  }

  /** Ends what a command started, first politely. */
  async function endFamily(place: Place, root: number, first: NodeJS.Signals = 'SIGTERM') {
    const members = new Map<number, OwnProcess>()
    const until = Date.now() + graceMs
    for (let i = 0; i < 100; i++) {
      const all = place.processes()
      // Once its parent is gone a process has a new one, so those seen before still count.
      for (const m of familyOf(new Set([root, ...members.keys()]), all)) members.set(m.pid, m)
      const left = all.filter((q) => members.has(q.pid))
      if (!left.length) return
      for (const q of left) signal(q.pid, i === 0 ? first : 'SIGKILL')
      if (i === 0) while (Date.now() < until && place.processes().some((q) => members.has(q.pid))) await Bun.sleep(30)
      else await Bun.sleep(20)
    }
  }
  async function endCommand(p: Project, c: Command, why: Why) {
    if (c.info.end) return
    c.why ??= why
    const place = await p.place
    // A shell a person types in takes no notice of SIGTERM.
    if (place) await endFamily(place, c.pid, c.info.kind === 'shell' ? 'SIGHUP' : 'SIGTERM')
    await c.ended
  }

  async function start(
    p: Project,
    kind: CommandInfo['kind'],
    input: Input,
    rules: { rules: Rules; rulesAt: number },
  ): Promise<Command> {
    const { stops } = p
    const cut = setRules(p, rules.rules, rules.rulesAt)
    await p.closing
    const now = running(p).filter((c) => c.info.kind === kind).length + p.starting[kind]
    if (now >= live.limits.commands) {
      await cut
      throw new TerminalFailure('busy')
    }
    p.starting[kind]++
    try {
      const place = await placeOf(p)
      await cut
      // "Stop everything" came while this was on its way in, and it is part of everything.
      if (p.stops !== stops) throw new TerminalFailure('stopped')
      return await launch(p, place, kind, input)
    } finally {
      p.starting[kind]--
    }
  }

  async function launch(p: Project, place: Place, kind: CommandInfo['kind'], input: Input): Promise<Command> {
    const id = crypto.randomUUID().slice(0, 8)
    const output = createOutput(config.outputBytes)
    const tell = atMostEvery(eventMs, () => emit('output', { project: p.id, id, written: output.written }))
    const add = (data: Uint8Array) => {
      output.add(data)
      tell()
    }

    const name = inNameOf(p, place, id, input, (text) => add(Buffer.from(text)))
    const file = `${id}.sh`
    const typed = kind === 'shell'
    const install = clearing.install(p.id, place.home)
    const text = typed ? `${shellRc}${install ?? ''}` : `${prelude}${install ?? ''}${input.text}\n`
    const script = place.script(file, `${name.exports}${text}`)
    const forget = () => {
      name.end()
      place.dropScript(file)
    }
    // For aina-dev, whose words are read by whoever this command is for.
    const spoken = { ...place.env, AINA_DEV_LANGUAGE: currentLanguage() }
    const { argv, cwd, env } = await place
      .enter(
        typed ? ['/bin/bash', '--noprofile', '--rcfile', script, '-i'] : ['/bin/bash', '--noprofile', '--norc', script],
        { cwd: place.home, env: typed ? spoken : { ...spoken, ...unattended } },
      )
      .catch((e) => {
        forget()
        throw e
      })
    const begun = Date.now()
    let write: Command['write'] = () => undefined
    let resize: Command['resize'] = () => undefined
    let proc: Bun.Subprocess
    let drained: Promise<unknown>
    if (input.size) {
      const done = Promise.withResolvers<void>()
      proc = Bun.spawn([...argv], {
        cwd,
        env: { ...env },
        terminal: { ...input.size, data: (_t: unknown, d: Uint8Array) => add(d), exit: () => done.resolve() },
      })
      drained = done.promise
      const { terminal } = proc
      write = (d) => void terminal?.write(d)
      resize = (cols, rows) => terminal?.resize(cols, rows)
    } else {
      // Its own session, so everything it leaves behind can still be found.
      const child = Bun.spawn([...argv], {
        cwd,
        env,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        detached: true,
      })
      proc = child
      const pour = async (from: ReadableStream<Uint8Array>) => {
        for await (const d of from) add(d)
      }
      drained = Promise.all([pour(child.stdout), pour(child.stderr)]).catch(() => undefined)
    }
    place.started(proc)

    const info: CommandInfo = {
      id,
      kind,
      text: input.text,
      tag: input.tag,
      startedAt: new Date(begun).toISOString(),
      end: null,
      written: 0,
    }
    const finish = async () => {
      const code = await proc.exited
      forget()
      // What it started ends with it, or `npm start &` would run on with nobody to see it.
      await endFamily(place, proc.pid)
      await Promise.race([drained, Bun.sleep(500)])
      clearTimeout(timer)
      const why = command.why ?? 'exited'
      command.info = {
        ...command.info,
        written: output.written,
        end: { at: new Date().toISOString(), code: why === 'exited' ? code : null, why },
      }
      p.usedAt = Date.now()
      emit('command', { project: p.id, command: command.info })
      forgetOld(p)
    }
    const gate = Promise.withResolvers<void>()
    const command: Command = { info, output, pid: proc.pid, write, resize, why: null, ended: gate.promise }
    p.commands.set(id, command)
    const minutes = input.minutes + (install ? installMinutes : 0)
    const timer = setTimeout(() => void endCommand(p, command, 'timeout'), minutes * 60_000)
    if (kind === 'shell') clearTimeout(timer)
    emit('command', { project: p.id, command: info })
    void finish()
      .catch((e) => log(`terminal ${id}: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => gate.resolve())
    return command
  }

  // No history file: the folder is the whole project's, what a person types in their shell is not.
  const shellRc = "umask 077\nPS1='\\w \\$ '\nPROMPT_DIRTRIM=3\nunset HISTFILE\n"
  const unattended = { PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }

  /** Not a command of anyone's: it shows nowhere, and only says how it went. `still` throws once it was stopped. */
  async function checkout(
    p: Project,
    place: Place,
    { who, head, until, still }: { who: Someone; head: string | null; until: number; still: () => void },
  ): Promise<CheckedOut> {
    const id = `checkout-${crypto.randomUUID().slice(0, 8)}`
    const name = inNameOf(p, place, id, who, () => undefined)
    const file = `${id}.sh`
    try {
      const script = place.script(file, `${name.exports}${checkoutScript(head)}`)
      const { argv, cwd, env } = await place.enter(['/bin/bash', '--noprofile', '--norc', script], {
        cwd: place.home,
        env: { ...place.env, ...unattended },
      })
      still()
      const child = Bun.spawn([...argv], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'], detached: true })
      place.started(child)
      p.helpers.add(child.pid)
      p.checkoutPid = child.pid
      // First politely, or git leaves the lock it holds on the repo, and nothing works there any more.
      const timer = setTimeout(() => void endFamily(place, child.pid), Math.max(0, until - Date.now()))
      const said = new Response(child.stderr).text()
      const state = checkedOut(await child.exited)
      clearTimeout(timer)
      p.helpers.delete(child.pid)
      p.checkoutPid = null
      if (state === 'moved') p.movedAt = Date.now()
      still()
      if (state === 'failed') log(`terminal ${p.id}: no repo at ~/app: ${(await said).trim().slice(-500)}`)
      return state === 'moved' ? 'ready' : state
    } finally {
      name.end()
      place.dropScript(file)
    }
  }

  function forgetOld(p: Project) {
    const old = [...p.commands.values()].filter((c) => c.info.end)
    for (const c of old.slice(0, Math.max(0, old.length - config.kept))) p.commands.delete(c.info.id)
  }
  const infoOf = (c: Command): CommandInfo => ({ ...c.info, written: c.output.written })

  // ——— Files. Each job is a process of the project's own, so it can reach only what the project can. ———

  /** With what it started: it has a process group of its own. */
  function endJob(job: ReturnType<typeof Bun.spawn>) {
    if (job.exitCode === null && job.signalCode === null) signal(-job.pid, 'SIGKILL')
  }

  async function startJob(p: Project, place: Place, job: FileJob) {
    // Not in the project's folder: Bun reads settings from where it is started.
    const { argv, cwd, env } = await place.enter([...config.self, '--files', place.home], { cwd: '/', env: {} })
    const child = Bun.spawn([...argv], { cwd, env, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', detached: true })
    place.started(child)
    p.helpers.add(child.pid)
    void child.exited.finally(() => p.helpers.delete(child.pid))
    const reader = child.stdout.getReader()
    let held = Buffer.alloc(0)
    async function inTime<T>(wait: Promise<T>): Promise<T> {
      const late = Promise.withResolvers<never>()
      const timer = setTimeout(() => {
        // Its end is not waited for: something else of the project's may hold the pipe open.
        late.reject(new TerminalFailure('timeout'))
        endJob(child)
      }, config.fileJobMs)
      try {
        return await Promise.race([wait, late.promise])
      } finally {
        clearTimeout(timer)
      }
    }
    async function firstLine(): Promise<Extract<FileAnswer, { ok: true }>> {
      for (;;) {
        const line = held.indexOf(10)
        if (line > answerBytes || (line < 0 && held.length > answerBytes)) break
        if (line >= 0) {
          const a = readAnswer(held.toString('utf8', 0, line))
          held = held.subarray(line + 1)
          if (!a) break
          if (!a.ok) throw new TerminalFailure(a.code, a.detail)
          return a
        }
        const { value, done } = await reader.read()
        if (done) throw new TerminalFailure('not_allowed', job.path)
        held = Buffer.concat([held, value])
      }
      endJob(child)
      log(`terminal ${p.id}: the file helper answered nonsense`)
      throw new TerminalFailure('internal')
    }
    async function upTo(max: number): Promise<{ data: Buffer; last: boolean }> {
      while (held.length < max) {
        const { value, done } = await reader.read()
        if (done) {
          const data = held
          held = Buffer.alloc(0)
          return { data, last: true }
        }
        held = Buffer.concat([held, value])
      }
      const data = held.subarray(0, max)
      held = Buffer.from(held.subarray(max))
      return { data, last: false }
    }
    child.stdin.write(`${JSON.stringify(job)}\n`)
    return {
      child,
      answer: () => inTime(firstLine()),
      rest: (max: number) => inTime(upTo(max)),
      async write(piece: Uint8Array) {
        child.stdin.write(piece)
        // It may have refused already and be gone. Its answer says why.
        await inTime(
          Promise.resolve(child.stdin.flush()).then(
            () => undefined,
            () => undefined,
          ),
        )
      },
    }
  }
  const startRead = async (project: string, path: string, offset: number, max: number | null) => {
    const p = projectOf(project)
    const job = await inPlace(p, (place) => startJob(p, place, { do: 'read', path, offset, max }))
    void job.child.stdin.end()
    return job
  }
  const startWrite = async (project: string, path: string, size: number) => {
    const p = projectOf(project)
    return inPlace(p, async (place) => {
      const room = await roomFor(p, place, size)
      try {
        return { room, job: await startJob(p, place, { do: 'write', path, size }) }
      } catch (e) {
        endRoom(room)
        throw e
      }
    })
  }

  const transferOf = (id: string): Transfer => {
    const t = transfers.get(id)
    if (!t) throw new TerminalFailure('unknown_transfer')
    t.usedAt = Date.now()
    return t
  }
  function dropTransfer(id: string) {
    const t = transfers.get(id)
    if (t) endJob(t.job)
    endRoom(t?.room ?? null)
    transfers.delete(id)
  }
  const pieceBytes = 1024 * 1024

  // ——— Limits, looked at every `lookMs` ———

  const freeMb = () => {
    const s = statfsSync(config.workspaces)
    return Math.round((s.bavail * s.bsize) / 1024 / 1024)
  }

  /** Whoever asks while it runs gets the same answer. */
  function measureDisk(p: Project, place: Place): Promise<void> {
    p.measuring ??= (async () => {
      const [before, from] = [p.disk, performance.now()]
      const kb = await place.diskKb()
      p.disk = { tookMs: performance.now() - from, kb, freeMb: freeMb() }
      for (const r of p.rooms) if (r.endedAt !== null && r.endedAt <= from) p.rooms.delete(r)
      p.usage = { ...p.usage, diskMb: Math.round(kb / 1024) }
      // Over the limit a project may still clean up. Only when it grows on does everything in it end, also
      // what left its command.
      if (kb > most(p, 'diskMb') * 1024 && before && kb > before.kb) void closeProject(p, 'disk')
    })().finally(() => {
      p.measuring = null
      p.measuredAt = performance.now()
    })
    return p.measuring
  }

  /** Before a file comes in, by a tool or from the library: whether the folder and the disk have room for it. */
  async function roomFor(p: Project, place: Place, bytes: number): Promise<Room> {
    const mb = 1024 * 1024
    const sum = (rooms: Iterable<Room>) => [...rooms].reduce((n, r) => n + r.bytes, 0)
    const fits = () => {
      if (!p.disk || p.disk.kb * 1024 + sum(p.rooms) + bytes > most(p, 'diskMb') * mb) return false
      const coming = [...projects.values()].flatMap((q) => [...q.rooms].filter((r) => r.endedAt === null))
      return freeMb() * mb - sum(coming) - bytes >= live.minFreeMb * mb
    }
    if (!fits()) {
      // What is known may be old, and the project may just have cleaned up.
      await measureDisk(p, place)
      if (!fits()) throw new TerminalFailure('disk_full')
    }
    const room: Room = { bytes, endedAt: null }
    p.rooms.add(room)
    return room
  }
  function endRoom(room: Room | null) {
    if (room) room.endedAt ??= performance.now()
  }

  /** Whether something runs that is neither the place itself nor one of the file helpers. */
  const strays = (p: Project, place: Place, all: readonly OwnProcess[]) =>
    all.some((q) => q.pid !== place.keeper() && !p.helpers.has(q.pid))

  async function look(p: Project, place: Place) {
    const all = place.processes()
    const memoryMb = Math.round(all.reduce((n, q) => n + q.memoryKb, 0) / 1024)
    if (memoryMb !== p.usage.memoryMb || p.watched) {
      p.usage = { ...p.usage, memoryMb }
      emit('usage', { project: p.id, ...p.usage })
    }
    if (memoryMb > most(p, 'memoryMb')) {
      const sizes = running(p).map((c) => {
        const family = familyOf(new Set([c.pid]), all)
        return { c, kb: family.reduce((n, q) => n + q.memoryKb, 0) }
      })
      const largest = sizes.sort((a, b) => b.kb - a.kb)[0]
      const stray = [...all].sort((a, b) => b.memoryKb - a.memoryKb)[0]
      if (largest && largest.kb >= (stray?.memoryKb ?? 0)) void endCommand(p, largest.c, 'memory')
      else if (stray) signal(stray.pid, 'SIGKILL')
    }
    const free = freeMb()
    if (free < live.minFreeMb && (running(p).length || strays(p, place, all))) return closeProject(p, 'disk')
    const { disk } = p
    const wrote = disk ? disk.freeMb - free : 0
    const due = performance.now() - p.measuredAt > Math.max(15 * lookMs, (disk?.tookMs ?? 0) * 20)
    if (due || (disk && wrote > 64 && disk.kb / 1024 + wrote > most(p, 'diskMb'))) {
      measureDisk(p, place).catch(failed(p))
    }

    const active = p.watched || running(p).some((c) => c.info.kind === 'command')
    if (active) {
      p.usedAt = Date.now()
      clearing.used(p.id, p.usedAt)
    } else if (Date.now() - p.usedAt > live.limits.idleMinutes * 60_000) await closeProject(p, 'idle')
  }
  const timer = setInterval(() => {
    for (const p of projects.values()) {
      if (p.place && !p.closing) void p.place.then((place) => look(p, place)).catch(() => undefined)
    }
    for (const [id, t] of transfers) if (Date.now() - t.usedAt > 60_000) dropTransfer(id)
  }, lookMs)

  const closeAll = (why: Why) => Promise.all([...projects.values()].map((p) => closeProject(p, why)))

  const handlers: Handlers<Requests> = {
    hello: () => ({
      kind: sandbox.kind,
      problem: problem()?.problem ?? null,
      detail: problem()?.detail ?? '',
      limits: live.limits,
      given: config.given,
    }),
    async configure(told) {
      live = config.read(told)
      reach.learn(live.network.own)
      announce()
      // Aina may be somewhere else now, which the open connections have to be asked about.
      await Promise.all(
        [...projects.values()].map(async (p) => {
          const place = await p.place?.catch(() => null)
          await place?.recheck().catch(failed(p))
        }),
      )
      return {}
    },
    async run({ project, text, tag, author, minutes, ...rules }) {
      const p = projectOf(project)
      const given = Math.min(minutes ?? live.limits.defaultMinutes, live.limits.maxMinutes)
      return infoOf(await start(p, 'command', { text, tag, author, minutes: given }, rules))
    },
    async shell({ project, tag, author, cols, rows, ...rules }) {
      const p = projectOf(project)
      return infoOf(await start(p, 'shell', { text: '', tag, author, minutes: 1, size: { cols, rows } }, rules))
    },
    async checkout({ project, tag, author, head, rules, rulesAt }) {
      const p = projectOf(project)
      const { stops } = p
      const until = Date.now() + checkoutMs
      const still = () => {
        if (p.stops !== stops) throw new TerminalFailure('stopped')
      }
      const cut = setRules(p, rules, rulesAt)
      return inPlace(p, async (place) => {
        await cut
        still()
        const answer = (state: CheckedOut) => ({ state, movedAt: p.movedAt })
        // Two at once would be in each other's way. Whoever wants the same as the first gets its answer.
        for (let first = p.checkingOut; first; first = p.checkingOut) {
          const state = await first.done.catch(() => null)
          still()
          if (state && first.head === head) return answer(state)
        }
        const known = p.current !== undefined && (head === null || p.current === head)
        if (known && lstatSync(join(place.home, 'app'), { throwIfNoEntry: false })) return answer('ready')
        const done = checkout(p, place, { who: { tag, author }, head, until, still })
          .then((state) => {
            p.current = state === 'ready' ? head : undefined
            return state
          })
          .finally(() => {
            p.checkingOut = null
          })
        p.checkingOut = { head, done }
        return answer(await done)
      })
    },
    async wait({ project, id, ms }) {
      const c = commandOf(project, id)
      await Promise.race([c.ended, Bun.sleep(ms)])
      return infoOf(c)
    },
    output({ project, id, from, max }) {
      const c = commandOf(project, id)
      const { from: at, data } = c.output.read(Math.max(0, from), max)
      return { value: { from: at, written: c.output.written }, body: data }
    },
    input({ project, id }, body) {
      const c = commandOf(project, id)
      if (c.info.end) throw new TerminalFailure('ended')
      const p = projectOf(project)
      p.usedAt = Date.now()
      c.write(body)
      return {}
    },
    resize({ project, id, cols, rows }) {
      const c = commandOf(project, id)
      if (!c.info.end) c.resize(cols, rows)
      return {}
    },
    async stop({ project, id }) {
      const c = commandOf(project, id)
      await endCommand(projectOf(project), c, 'stopped')
      return infoOf(c)
    },
    list({ project }) {
      const p = projectOf(project)
      return { commands: [...p.commands.values()].map(infoOf), usage: p.usage }
    },
    async rules({ project, rules, rulesAt }) {
      await setRules(projectOf(project), rules, rulesAt)
      return {}
    },
    async read_file({ project, path, offset, max }) {
      const job = await startRead(project, path, offset, max)
      const { path: read, size } = await job.answer()
      return { value: { path: read, size }, body: (await job.rest(max + 1)).data }
    },
    async write_file({ project, path }, body) {
      const { room, job } = await startWrite(project, path, body.length)
      try {
        await job.write(body)
        void job.child.stdin.end()
        const { path: written, size } = await job.answer()
        return { path: written, size }
      } finally {
        endRoom(room)
      }
    },
    async put_start({ project, path, size }) {
      const { room, job } = await startWrite(project, path, size)
      const id = crypto.randomUUID()
      let left = size
      transfers.set(id, {
        project,
        job: job.child,
        room,
        read: null,
        async write(piece) {
          left -= piece.length
          // It was let in as this large and no larger.
          if (left < 0) throw new TerminalFailure('internal', 'size')
          await job.write(piece)
        },
        async finish() {
          await job.child.stdin.end()
          return job.answer()
        },
        usedAt: Date.now(),
      })
      return { transfer: id }
    },
    async put_piece({ transfer }, body) {
      await transferOf(transfer).write?.(body)
      return {}
    },
    async put_end({ transfer }) {
      const { path } = await transferOf(transfer)
        .finish()
        .finally(() => dropTransfer(transfer))
      return { path }
    },
    async take_start({ project, path }) {
      const job = await startRead(project, path, 0, null)
      const { path: read, size } = await job.answer()
      const id = crypto.randomUUID()
      transfers.set(id, {
        project,
        job: job.child,
        room: null,
        write: null,
        read: () => job.rest(pieceBytes),
        finish: async () => ({ ok: true, path: read, size }),
        usedAt: Date.now(),
      })
      return { transfer: id, path: read, size }
    },
    async take_piece({ transfer }) {
      const piece = await transferOf(transfer).read?.()
      if (!piece) throw new TerminalFailure('unknown_transfer')
      if (piece.last) dropTransfer(transfer)
      return { value: { last: piece.last }, body: piece.data }
    },
    drop_transfer({ transfer }) {
      dropTransfer(transfer)
      return {}
    },
    async door_take({ project, exchange }) {
      const piece = await exchangeOf(project, exchange).take()
      return piece ? { value: { last: false }, body: piece } : { last: true }
    },
    door_answer({ project, exchange, status, type, note }) {
      const e = exchangeOf(project, exchange)
      if (note) projects.get(project)?.keys.get(e.key)?.say(note)
      e.head(status, type)
      return {}
    },
    async door_give({ project, exchange, last }, body) {
      const e = exchangeOf(project, exchange)
      if (body.length) await e.give(body)
      if (last) e.end()
      return {}
    },
    door_drop({ project, exchange }) {
      exchangeOf(project, exchange).drop()
      return {}
    },
    async dev_get({ project, id, path, accept }) {
      return (await devOf(project)).get(id, path, accept)
    },
    dev_drop({ project, id }) {
      projects.get(project)?.dev?.drop(id)
      return {}
    },
    async dev_open({ project, socket, path, protocol }) {
      await (await devOf(project)).open(socket, path, protocol)
      return {}
    },
    dev_send({ project, socket, data }) {
      projects.get(project)?.dev?.send(socket, data)
      return {}
    },
    dev_close({ project, socket }) {
      projects.get(project)?.dev?.close(socket)
      return {}
    },
    async stop_project({ project }) {
      await closeProject(projectOf(project), 'stopped')
      return {}
    },
    watched({ projects: ids }) {
      for (const p of projects.values()) p.watched = ids.includes(p.id)
      return {}
    },
    async folder_size({ project }) {
      if (!isProjectId(project)) throw new TerminalFailure('internal', 'project')
      return { bytes: (await sandbox.sizeKb(project)) * 1024 }
    },
    async clearable({ project }) {
      if (!isProjectId(project)) throw new TerminalFailure('internal', 'project')
      return { bytes: problem() ? 0 : await clearing.bytes(project) }
    },
    async clear({ project }) {
      const p = projectOf(project)
      if (problem() || !config.kit) return { bytes: 0, busy: false }
      await clearing.looked(project)
      const place = await p.place?.catch(() => null)
      // From here to `clear` nothing waits, so nobody gets in between.
      const works = place && strays(p, place, place.processes())
      if (someoneIn(p) || running(p).length || p.helpers.size || works) return { bytes: 0, busy: true }
      if ([...transfers.values()].some((t) => t.project === project)) return { bytes: 0, busy: true }
      const done = clearing.clear(project, () => closeProject(p, 'idle'))
      const bytes = await Promise.race([done, Bun.sleep(config.clearing?.answerMs ?? answerMs).then(() => null)])
      // Whoever came in meanwhile ended it.
      return { bytes, busy: bytes === 0 && (someoneIn(p) || running(p).length > 0) }
    },
    async keep({ projects: ids }) {
      const all = problem() ? [] : [...new Set([...sandbox.projects(), ...clearing.noted()])]
      const gone = all.filter((id) => isProjectId(id) && !ids.includes(id))
      let deleted = 0
      for (const id of gone) {
        const p = projects.get(id)
        if (p) await closeProject(p, 'stopped')
        await clearing.stop(id)
        projects.delete(id)
        if (await sandbox.remove(id)) {
          clearing.forget(id)
          deleted++
        }
      }
      return { deleted }
    },
  }

  const server = await serveProgram<Requests, Events>({
    socket: config.socket,
    handlers,
    async onGone() {
      // The next aina counts from the beginning.
      for (const p of projects.values()) p.rulesAt = 0
      await closeAll('lost')
    },
    log,
  })
  announce()

  return {
    whenDisconnected: server.whenDisconnected,
    kill: () => sandbox.kill(),
    async stop() {
      clearInterval(timer)
      await Promise.all([clearing.close(), closeAll('lost')])
      server.close()
    },
  }
}
