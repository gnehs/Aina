/**
 * The terminal program: every project's commands and shells, each project in a place of its own, within
 * limits, behind one Unix socket. It answers one aina at a time, and when that connection ends everything
 * it runs ends with it. What commands wrote stays readable until the program itself ends.
 */
import { statfsSync } from 'node:fs'
import type { Refusal } from '../core/reach'
import type { Lookup } from '../programs/proxy'
import { createReach, type OwnName } from '../programs/reach'
import { type Handlers, serveProgram } from '../programs/serve'
import type { FileAnswer, FileJob } from './files'
import { createOutput, type Output } from './output'
import {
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
import { familyOf, type OwnProcess, type Place, type Sandbox, signal } from './sandbox'

export type HostConfig = Lookup & {
  readonly socket: string
  readonly workspaces: string
  readonly runtime: string
  readonly limits: Limits
  readonly outputBytes: number
  /** Ended commands kept for each project. */
  readonly kept: number
  /** Below this much free space on the disk, commands that write are stopped. */
  readonly minFreeMb: number
  readonly own: readonly OwnName[]
  readonly allowPrivate: readonly string[]
  /** What a refused connection reads. */
  readonly explain: (host: string, why: Refusal) => string
  readonly self: readonly string[]
  readonly mayOpen?: (address: string) => boolean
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
type Project = {
  readonly id: string
  rules: Rules
  place: Promise<Place> | null
  closing: Promise<void> | null
  readonly commands: Map<string, Command>
  usedAt: number
  watched: boolean
  usage: Usage
  disk: { at: number; tookMs: number; mb: number; freeMb: number; measuring: boolean } | null
}
type Transfer = {
  readonly project: string
  readonly job: ReturnType<typeof Bun.spawn>
  readonly write: ((piece: Uint8Array) => Promise<void>) | null
  readonly read: (() => Promise<{ data: Buffer; last: boolean }>) | null
  readonly finish: () => Promise<Extract<FileAnswer, { ok: true }>>
  usedAt: number
}

const noRules: Rules = { sites: [], opened: [] }
const eventMs = 16
const graceMs = 1_500
const fileJobMs = 30_000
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
  const { limits } = config
  const projects = new Map<string, Project>()
  const transfers = new Map<string, Transfer>()
  const reach = createReach(config)
  const problem: { problem: Problem; detail: string } | null = await sandbox.check()

  const emit = <N extends EventName>(event: N, value: Events[N]) => server.emit({ event, value } as TerminalEvent)

  function projectOf(id: string): Project {
    if (!isProjectId(id)) throw new TerminalFailure('internal', 'project')
    let p = projects.get(id)
    if (!p) {
      p = {
        id,
        rules: noRules,
        place: null,
        closing: null,
        commands: new Map(),
        usedAt: Date.now(),
        watched: false,
        usage: { memoryMb: 0, diskMb: null },
        disk: null,
      }
      projects.set(id, p)
    }
    return p
  }
  const running = (p: Project) => [...p.commands.values()].filter((c) => !c.info.end)
  const commandOf = (project: string, id: string): Command => {
    const c = projects.get(project)?.commands.get(id)
    if (!c) throw new TerminalFailure('unknown_command')
    return c
  }

  /** The project's place, opened when it is not. */
  async function placeOf(p: Project): Promise<Place> {
    if (problem) throw new TerminalFailure('not_ready', problem.problem)
    await p.closing
    p.usedAt = Date.now()
    if (!p.place) {
      const opening = sandbox.open(p.id, {
        ...reach.lookup,
        policy: reach.policy({ sites: () => p.rules.sites, opened: () => p.rules.opened }),
        onRefused: ({ host, port }, why) => emit('refused', { project: p.id, host, port, why }),
        explain: ({ host }, why) => config.explain(host, why),
      })
      p.place = opening
      opening.catch((e) => {
        log(`terminal ${p.id}: ${e instanceof Error ? e.message : String(e)}`)
        if (p.place === opening) p.place = null
      })
    }
    return p.place.catch(() => {
      throw new TerminalFailure('not_ready', 'system')
    })
  }

  async function setRules(p: Project, rules: Rules) {
    const same = JSON.stringify(rules) === JSON.stringify(p.rules)
    p.rules = rules
    if (!same) await (await p.place)?.recheck()
  }

  async function closeProject(p: Project, why: Why) {
    if (p.closing) return p.closing
    const place = p.place
    if (!place) return
    p.closing = (async () => {
      const open = running(p)
      for (const c of open) c.why ??= why
      for (const [id, t] of transfers) if (t.project === p.id) dropTransfer(id)
      await (await place.catch(() => null))?.close()
      await Promise.all(open.map((c) => c.ended))
      p.place = null
      p.usage = { ...p.usage, memoryMb: 0 }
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
    input: { text: string; tag: string; rules: Rules; minutes: number; size?: { cols: number; rows: number } },
  ): Promise<Command> {
    const place = await placeOf(p)
    await setRules(p, input.rules)
    if (running(p).filter((c) => c.info.kind === kind).length >= limits.commands) throw new TerminalFailure('busy')
    const id = crypto.randomUUID().slice(0, 8)
    const output = createOutput(config.outputBytes)
    const tell = atMostEvery(eventMs, () => emit('output', { project: p.id, id, written: output.written }))
    const add = (data: Uint8Array) => {
      output.add(data)
      tell()
    }

    const script = kind === 'command' ? place.script(`${id}.sh`, `${prelude}${input.text}\n`) : null
    const argv = await place.enter(
      script
        ? ['/bin/bash', '--noprofile', '--norc', script]
        : ['/bin/bash', '--noprofile', '--rcfile', shellRc(place), '-i'],
    )
    const env = script ? { ...place.env, PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' } : place.env
    const begun = Date.now()
    let write: Command['write'] = () => undefined
    let resize: Command['resize'] = () => undefined
    let proc: Bun.Subprocess
    let drained: Promise<unknown>
    if (input.size) {
      const done = Promise.withResolvers<void>()
      proc = Bun.spawn(argv, {
        cwd: place.home,
        env: { ...env },
        terminal: { ...input.size, data: (_t: unknown, d: Uint8Array) => add(d), exit: () => done.resolve() },
      })
      drained = done.promise
      const { terminal } = proc
      write = (d) => void terminal?.write(d)
      resize = (cols, rows) => terminal?.resize(cols, rows)
    } else {
      // Its own session, so everything it leaves behind can still be found.
      const child = Bun.spawn(argv, {
        cwd: place.home,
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
    place.started(proc.pid)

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
      // What it started ends with it, or `npm start &` would run on with nobody to see it.
      await endFamily(place, proc.pid)
      await Promise.race([drained, Bun.sleep(500)])
      if (script) place.dropScript(`${id}.sh`)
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
    const timer = setTimeout(() => void endCommand(p, command, 'timeout'), input.minutes * 60_000)
    if (kind === 'shell') clearTimeout(timer)
    emit('command', { project: p.id, command: info })
    void finish()
      .catch((e) => log(`terminal ${id}: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => gate.resolve())
    return command
  }

  // No history file: the folder is the whole project's, what a person types in their shell is not.
  const shellRc = (place: Place) =>
    place.script('shell.rc', "umask 077\nPS1='\\w \\$ '\nPROMPT_DIRTRIM=3\nunset HISTFILE\n")

  function forgetOld(p: Project) {
    const old = [...p.commands.values()].filter((c) => c.info.end)
    for (const c of old.slice(0, Math.max(0, old.length - config.kept))) p.commands.delete(c.info.id)
  }
  const infoOf = (c: Command): CommandInfo => ({ ...c.info, written: c.output.written })

  // ——— Files. Each job is a process of the project's own, so it can reach only what the project can. ———

  async function startJob(project: string, job: FileJob, timeoutMs: number | null) {
    const p = projectOf(project)
    const place = await placeOf(p)
    const argv = await place.enter([...config.self, '--files', place.home])
    const child = Bun.spawn(argv, {
      cwd: place.home,
      env: { PATH: place.env.PATH ?? '' },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'ignore',
      detached: true,
    })
    place.started(child.pid)
    const timer = timeoutMs === null ? null : setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    const reader = child.stdout.getReader()
    let held = Buffer.alloc(0)
    const answer = async (): Promise<Extract<FileAnswer, { ok: true }>> => {
      for (;;) {
        const line = held.indexOf(10)
        if (line >= 0) {
          const a = JSON.parse(held.toString('utf8', 0, line)) as FileAnswer
          held = held.subarray(line + 1)
          if (!a.ok) throw new TerminalFailure(a.code, a.detail)
          return a
        }
        const { value, done } = await reader.read()
        if (done) throw new TerminalFailure(child.signalCode ? 'timeout' : 'not_allowed', job.path)
        held = Buffer.concat([held, value])
      }
    }
    child.stdin.write(`${JSON.stringify(job)}\n`)
    child.exited.finally(() => timer && clearTimeout(timer))
    return {
      child,
      answer,
      async rest(max: number): Promise<{ data: Buffer; last: boolean }> {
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
      },
    }
  }

  const transferOf = (id: string): Transfer => {
    const t = transfers.get(id)
    if (!t) throw new TerminalFailure('unknown_transfer')
    t.usedAt = Date.now()
    return t
  }
  function dropTransfer(id: string) {
    transfers.get(id)?.job.kill('SIGKILL')
    transfers.delete(id)
  }
  const pieceBytes = 1024 * 1024

  // ——— Limits, looked at once a second ———

  async function measureDisk(p: Project, place: Place) {
    if (p.disk?.measuring) return
    const before = p.disk
    p.disk = { at: Date.now(), tookMs: 0, mb: before?.mb ?? 0, freeMb: freeMb(), measuring: true }
    const from = performance.now()
    const du = Bun.spawn(['du', '-skx', place.home], { stdout: 'pipe', stderr: 'ignore' })
    const kb = Number((await new Response(du.stdout).text()).split('\t')[0]) || 0
    const mb = Math.round(kb / 1024)
    p.disk = { at: Date.now(), tookMs: performance.now() - from, mb, freeMb: freeMb(), measuring: false }
    p.usage = { ...p.usage, diskMb: mb }
    // Over the limit a project may still clean up. Only what makes it grow is stopped.
    if (mb > limits.diskMb && before && mb > before.mb) stopAll(p, 'disk')
  }
  const freeMb = () => {
    const s = statfsSync(config.workspaces)
    return Math.round((s.bavail * s.bsize) / 1024 / 1024)
  }
  const stopAll = (p: Project, why: Why) => {
    for (const c of running(p)) void endCommand(p, c, why)
  }

  async function look(p: Project, place: Place) {
    const all = place.processes()
    const memoryMb = Math.round(all.reduce((n, q) => n + q.memoryKb, 0) / 1024)
    if (memoryMb !== p.usage.memoryMb || p.watched) {
      p.usage = { ...p.usage, memoryMb }
      emit('usage', { project: p.id, ...p.usage })
    }
    if (memoryMb > limits.memoryMb) {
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
    if (free < config.minFreeMb && running(p).length) stopAll(p, 'disk')
    const { disk } = p
    const wrote = disk ? disk.freeMb - free : 0
    const due = !disk || Date.now() - disk.at > Math.max(15_000, disk.tookMs * 20)
    if (due || (disk && !disk.measuring && wrote > 64 && disk.mb + wrote > limits.diskMb)) void measureDisk(p, place)

    const active = p.watched || running(p).some((c) => c.info.kind === 'command')
    if (active) p.usedAt = Date.now()
    else if (Date.now() - p.usedAt > limits.idleMinutes * 60_000) await closeProject(p, 'idle')
  }
  const timer = setInterval(() => {
    for (const p of projects.values()) {
      if (p.place && !p.closing) void p.place.then((place) => look(p, place)).catch(() => undefined)
    }
    for (const [id, t] of transfers) if (Date.now() - t.usedAt > 60_000) dropTransfer(id)
  }, 1_000)

  const closeAll = (why: Why) => Promise.all([...projects.values()].map((p) => closeProject(p, why)))

  const handlers: Handlers<Requests> = {
    hello: () => ({
      kind: sandbox.kind,
      problem: problem?.problem ?? null,
      detail: problem?.detail ?? '',
      limits,
    }),
    async run({ project, text, tag, minutes, rules }) {
      const p = projectOf(project)
      const given = Math.min(minutes ?? limits.defaultMinutes, limits.maxMinutes)
      return infoOf(await start(p, 'command', { text, tag, rules, minutes: given }))
    },
    async shell({ project, tag, cols, rows, rules }) {
      const p = projectOf(project)
      return infoOf(await start(p, 'shell', { text: '', tag, rules, minutes: 1, size: { cols, rows } }))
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
    async rules({ project, rules }) {
      await setRules(projectOf(project), rules)
      return {}
    },
    async read_file({ project, path, offset, max }) {
      const job = await startJob(project, { do: 'read', path, offset, max }, fileJobMs)
      void job.child.stdin.end()
      const { path: read, size } = await job.answer()
      return { value: { path: read, size }, body: (await job.rest(max + 1)).data }
    },
    async write_file({ project, path }, body) {
      const job = await startJob(project, { do: 'write', path, size: body.length }, fileJobMs)
      job.child.stdin.write(body)
      void job.child.stdin.end()
      const { path: written, size } = await job.answer()
      return { path: written, size }
    },
    async put_start({ project, path, size }) {
      const job = await startJob(project, { do: 'write', path, size }, null)
      const id = crypto.randomUUID()
      transfers.set(id, {
        project,
        job: job.child,
        read: null,
        async write(piece) {
          job.child.stdin.write(piece)
          await job.child.stdin.flush()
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
      const job = await startJob(project, { do: 'read', path, offset: 0, max: null }, null)
      void job.child.stdin.end()
      const { path: read, size } = await job.answer()
      const id = crypto.randomUUID()
      transfers.set(id, {
        project,
        job: job.child,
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
    async stop_project({ project }) {
      await closeProject(projectOf(project), 'stopped')
      return {}
    },
    watched({ projects: ids }) {
      for (const p of projects.values()) p.watched = ids.includes(p.id)
      return {}
    },
    async keep({ projects: ids }) {
      const gone = problem ? [] : sandbox.projects().filter((id) => isProjectId(id) && !ids.includes(id))
      for (const id of gone) {
        const p = projects.get(id)
        if (p) await closeProject(p, 'stopped')
        projects.delete(id)
        await sandbox.remove(id)
      }
      return { deleted: gone.length }
    },
  }

  const server = await serveProgram<Requests, Events>({
    socket: config.socket,
    handlers,
    onGone: () => closeAll('lost').then(() => undefined),
    log,
  })

  return {
    problem,
    whenDisconnected: server.whenDisconnected,
    kill: () => sandbox.kill(),
    async stop() {
      clearInterval(timer)
      await closeAll('lost')
      server.close()
    },
  }
}
