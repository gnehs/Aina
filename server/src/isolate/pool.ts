/**
 * Runs work on other people's content (a sheet's formulas, a long Markdown parse, a file someone brought
 * in) in child processes, so it can never block or take down the server: past its time it is killed, a
 * crash or running out of memory ends only that child, and how many run at once is bounded and shared
 * fairly between people.
 *
 * A child locks itself in before it gets any of it (confine.ts): it opens no file, reaches no network and
 * starts nothing. Where that cannot be done, or a trial at the start shows that it does not hold, nothing
 * runs at all: every job is answered with `unconfined`, and the reason is in the server's log.
 *
 * One isolate is one child entry file that calls `serve(jobs)` (serve.ts):
 *
 *   const engine = isolate<typeof jobs>({ entry: join(import.meta.dir, 'engine-child.ts'), timeoutMs: 8000 })
 *   const r = await engine.run('recalc', principalOf(session.actor), input)
 *   if (!r.ok) r.why // 'timeout' | 'crashed' | 'failed' | 'busy' | 'too_large' | 'unconfined'
 *
 * Input, partial results and output cross as JSON text: plain values only, no Map, Date or undefined.
 * Files a job needs are named when it runs (`JobFiles`), and the child asks for them (files.ts).
 *
 * A child that has worked stays warm for the same owner only. Should one person's file break into it, it
 * never meets anyone else's.
 *
 * Child processes, not Bun workers: both stop a synchronous loop within milliseconds and start in about
 * 130 ms, but a worker shares the server's heap and address space, so running out of memory or a crash
 * in native code still ends the server. A process also gets no environment (no secrets) and a lower
 * scheduling priority. The price is about 20 ms per 10 MB moved each way.
 */
import { realpathSync } from 'node:fs'
import { type FileHandle, open as openFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join, sep } from 'node:path'
import { type Language, original } from '../core/languages'
import { currentLanguage } from '../core/speaking'
import { text } from '../core/text'
import type { Targets } from './attempts'
import { type Line, lineTo } from './line'
import { packOf, packsFolder } from './packs'
import { usageOf } from './usage'
import { type FromChild, frames, headOf, type OpenReason } from './wire'

/** `unconfined`: this machine cannot lock a child in, so no job runs on it. */
export type FailureReason = 'timeout' | 'crashed' | 'failed' | 'busy' | 'too_large' | 'unconfined'
/** `partial` is the last value the job emitted before it failed. */
export type JobResult<O, P> =
  { readonly ok: true; readonly value: O } | { readonly ok: false; readonly why: FailureReason; readonly partial?: P }

/** A job as the child defines it. `emit` hands over a result that survives if the rest does not finish. */
export type Job<I, O, P = never> = (input: I, emit: (partial: P) => void) => O | Promise<O>
export type Jobs = { readonly [name: string]: Job<never, unknown, unknown> }
type InputOf<J> = J extends (input: infer I, ...rest: never[]) => unknown ? I : never
type OutputOf<J> = J extends (...args: never[]) => infer O ? Awaited<O> : never
type PartialOf<J> = J extends (input: never, emit: (partial: infer P) => void) => unknown ? P : never

export type IsolateOptions = {
  /** Absolute path of the child's entry file. */
  readonly entry: string
  /** How long one job may run, counted from when the child starts on it. */
  readonly timeoutMs: number
  /** The child is killed when its resident memory passes this. */
  readonly maxMemoryMb?: number
  /** Longest input and output, in bytes of JSON. */
  readonly maxBytes?: number
  /**
   * Folders of the program itself that jobs may ask files and modules from. For reading only, none unless
   * named, and never a folder with anyone's data in it: a job's own files are named with the job.
   */
  readonly folders?: readonly string[]
}
/** The files one job may use, by their whole paths, and the one it may write. */
export type JobFiles = { readonly read?: readonly string[]; readonly write?: string }
export type Isolate<J extends Jobs> = {
  /**
   * Runs one job. `owner` is who the work is done for (principalOf the caller): no owner may hold every
   * slot, and waiting owners take turns.
   */
  run<K extends keyof J & string>(
    job: K,
    owner: string,
    input: InputOf<J[K]>,
    files?: JobFiles,
  ): Promise<JobResult<OutputOf<J[K]>, PartialOf<J[K]>>>
}

type Limits = {
  /** Jobs running at once, over every isolate. */
  readonly slots: number
  /** Jobs one owner may have waiting; more are refused as busy. */
  readonly queuePerOwner: number
  /** How long a job waits for a slot before it is refused as busy. */
  readonly queueMs: number
  /** How long an unused child stays warm. */
  readonly idleMs: number
  /** Loading a child's modules on a slow or busy machine. */
  readonly startMs: number
  /** Unused children kept over all owners. The one unused longest goes first. */
  readonly idle: number
  /** How often the server looks at what each child uses (usage.ts). */
  readonly lookMs: number
}
/** At least two, so one owner's job never keeps everyone else waiting even on a single core. */
export const defaultLimits: Limits = {
  slots: Math.min(4, Math.max(2, availableParallelism() - 1)),
  queuePerOwner: 16,
  queueMs: 10_000,
  idleMs: 300_000,
  startMs: 20_000,
  idle: 8,
  lookMs: 1000,
}
/** What an unused child may still compute: some clearing up, and then next to nothing. */
const restMs = 2000
const restShare = 0.2
const defaultMaxMemoryMb = 1024
/** A child that holds more than this after a job is not kept, however much the job itself may use. */
const keptMemoryMb = 512
const defaultMaxBytes = 128 * 1024 * 1024
/** Of a job's output file. */
const maxWritten = 1024 * 1024 * 1024
const perRead = 1024 * 1024

type Settled = { ok: true; value: string } | { ok: false; why: FailureReason }
type Options = Required<IsolateOptions> & {
  /** Its packages in one file (packs.ts). */
  readonly pack: string | null
}
type Task = {
  readonly options: Options
  readonly owner: string
  readonly job: string
  /** Of the words it makes, such as what a file loses on its way in. */
  readonly language: Language
  readonly input: Buffer
  readonly files: JobFiles
  readonly partial: (value: string) => void
  readonly settle: (r: Settled) => void
}
type Child = {
  readonly proc: Bun.Subprocess
  readonly options: Options
  /** Whose jobs it has had. It gets no one else's. */
  readonly owner: string
  readonly line: Line
  ready: boolean
  /** The job it is on, or null when it waits warm. */
  busy: Task | null
  /** It waits for an answer about a file. */
  asking: boolean
  /** What the job has written so far. */
  out: { readonly file: FileHandle; size: number } | null
  /** The first look since it is unused. */
  rest: { readonly at: number; readonly cpuMs: number } | null
  timer: ReturnType<typeof setTimeout> | null
}

/** Why no child may run here, and the reason in the log. */
export type Open = { readonly why: OpenReason; readonly detail: string }

/** The real path of one of the program's own files, for an isolate that may ask for them. */
function ofProgram({ folders }: Options, path: string): string | null {
  if (folders.length === 0) return null
  try {
    const real = realpathSync(path)
    return folders.some((f) => `${real}${sep}`.startsWith(`${f}${sep}`)) ? real : null
  } catch {
    return null
  }
}

function resolved(options: Options, { specifier, from }: Extract<FromChild, { type: 'resolve' }>): string | null {
  const folder = ofProgram(options, from)
  if (folder === null) return null
  try {
    return ofProgram(options, Bun.resolveSync(specifier, folder))
  } catch {
    return null
  }
}

export function createIsolates(
  overrides: Partial<Limits> = {},
  /** What tries the locks. Tests put one here that is not locked in. */
  trialEntry = join(import.meta.dir, 'trial-child.ts'),
  packs = packsFolder,
) {
  const limits = { ...defaultLimits, ...overrides }
  /** In the order they last worked. */
  const children = new Set<Child>()
  /** Waiting tasks by owner. Map order is whose turn is next: an owner served goes to the back. */
  const waiting = new Map<string, Task[]>()
  /** Set for good once a child could not be locked in. */
  let open: Open | null = null
  let checking: Promise<Open | null> | null = null
  let watching: ReturnType<typeof setInterval> | null = null

  const running = () => [...children].flatMap((c) => c.busy ?? [])

  function start(options: Options, owner: string): Child {
    const { entry, pack } = options
    const packages = pack === null ? [] : ['--preload', pack]
    const proc = Bun.spawn([process.execPath, '--no-env-file', ...packages, entry, String(options.maxMemoryMb)], {
      cwd: import.meta.dir,
      env: { NODE_ENV: process.env.NODE_ENV ?? 'production' },
      stdio: ['ignore', 'ignore', 'inherit', 'pipe'],
    })
    const fd = proc.stdio[3]
    if (typeof fd !== 'number') throw new Error('isolate: a child without a socket')
    const read = frames(
      Math.max(options.maxBytes, perRead),
      (header, body) => received(child, header, body),
      (why) => {
        kill(child)
        finish(child, { ok: false, why })
      },
    )
    const line = lineTo(fd, read, () => broken(child))
    const state = { ready: false, busy: null, asking: false, out: null, rest: null, timer: null }
    const child: Child = { proc, options, owner, line, ...state }
    children.add(child)
    watching ??= setInterval(look, limits.lookMs).unref()
    return child
  }

  /**
   * A child ends itself when it holds too much (watchdog.ts), and one that was broken into may have stopped
   * doing so, or go on computing for itself once its job is done. The server sees both from outside.
   */
  function look() {
    for (const child of children) {
      const use = usageOf(child.proc.pid)
      if (!use) continue
      if (use.rssMb > child.options.maxMemoryMb) broken(child)
      else if (!child.busy) {
        const now = performance.now()
        child.rest ??= { at: now, cpuMs: use.cpuMs }
        if (use.cpuMs - child.rest.cpuMs > restMs + (now - child.rest.at) * restShare) kill(child)
      }
    }
    if (children.size > 0 || !watching) return
    clearInterval(watching)
    watching = null
  }

  function kill(child: Child) {
    children.delete(child)
    if (child.timer) clearTimeout(child.timer)
    child.proc.kill('SIGKILL')
    child.line.end()
  }

  function clock(child: Child, ms: number, expired: () => void) {
    if (child.timer) clearTimeout(child.timer)
    child.timer = setTimeout(expired, ms)
  }

  /** Ends the child's job and gives its slot to the next one waiting. */
  function finish(child: Child, result: Settled) {
    const { busy, out } = child
    if (!busy) return
    child.busy = null
    child.out = null
    if (out)
      void out.file.close().then(
        () => busy.settle(result),
        () => busy.settle({ ok: false, why: 'failed' }),
      )
    else busy.settle(result)
    if (children.delete(child)) {
      children.add(child)
      clock(child, limits.idleMs, () => kill(child))
      child.timer?.unref()
      child.proc.unref()
      child.line.hold(false)
      const idle = [...children].filter((c) => !c.busy)
      for (const c of idle.slice(0, Math.max(0, idle.length - limits.idle))) kill(c)
    }
    pump()
  }

  function send(child: Child) {
    const { busy } = child
    if (!busy) return
    clock(child, busy.options.timeoutMs, () => {
      kill(child)
      finish(child, { ok: false, why: 'timeout' })
    })
    void child.line.send(headOf({ type: 'job', job: busy.job, language: busy.language }, busy.input.length), busy.input)
  }

  /** From now on nothing runs. The child said why, or the trial did. */
  function giveUp(why: Open) {
    if (!open) console.error(text.isolate.log(why.why, why.detail))
    open ??= why
    for (const queue of waiting.values()) for (const task of queue) task.settle({ ok: false, why: 'unconfined' })
    waiting.clear()
  }

  function received(child: Child, m: FromChild, body: Buffer) {
    // Before it has had anyone's content, so it is still our own code that says so.
    if (m.type === 'open' && !child.ready) {
      giveUp({ why: m.why, detail: m.detail })
      kill(child)
      return finish(child, { ok: false, why: 'unconfined' })
    }
    if (m.type === 'ready' && !child.ready) {
      child.ready = true
      return send(child)
    }
    const { busy } = child
    // Nobody asked it anything, or it speaks before it has its answer: not our code any more.
    if (!busy || !child.ready || child.asking || child.line.behind()) return broken(child)
    if ((m.type === 'partial' || m.type === 'done') && body.length > busy.options.maxBytes) {
      kill(child)
      return finish(child, { ok: false, why: 'too_large' })
    }
    switch (m.type) {
      case 'partial':
        return busy.partial(body.toString('utf8'))
      case 'failed':
        console.error(`isolate ${child.options.entry}: ${busy.job} failed: ${m.message}`)
        // Whatever state the failure left behind goes with the process.
        kill(child)
        return finish(child, { ok: false, why: 'failed' })
      case 'done':
        // A child that keeps growing is replaced before the next job has less room than the first.
        if (m.rssMb > Math.min(child.options.maxMemoryMb / 2, keptMemoryMb)) kill(child)
        return finish(child, { ok: true, value: body.toString('utf8') })
      case 'read':
      case 'resolve':
      case 'write':
        child.asking = true
        answer(child, busy, m, body).catch(() => broken(child))
        return
      default:
        return broken(child)
    }
  }
  function broken(child: Child) {
    kill(child)
    finish(child, { ok: false, why: 'crashed' })
  }

  /** Exactly one answer. Rejects when one cannot be given whole. */
  async function answer(
    child: Child,
    { files, options }: Task,
    m: Extract<FromChild, { type: 'read' | 'resolve' | 'write' }>,
    body: Buffer,
  ): Promise<void> {
    // It may ask again once it has the last of it, which is before anything here is told so.
    const last = (...parts: readonly Uint8Array[]) => {
      child.asking = false
      return child.line.send(...parts)
    }
    const no = () => last(headOf({ type: 'answer', ok: false }))
    const yes = (length: number) => headOf({ type: 'answer', ok: true }, length)
    if (m.type === 'write') {
      if (files.write === undefined || (child.out?.size ?? 0) + body.length > maxWritten) return no()
      if (!child.out) {
        const file = await openFile(files.write, 'w')
        // It was ended meanwhile, and no one else would close this.
        if (!children.has(child)) return file.close()
        child.out = { file, size: 0 }
      }
      child.out.size += body.length
      await child.out.file.writeFile(body)
      return last(yes(0))
    }
    if (m.type === 'resolve') {
      const found = Buffer.from(resolved(options, m) ?? '')
      return found.length ? last(yes(found.length), found) : no()
    }
    const path = files.read?.includes(m.path) ? m.path : ofProgram(options, m.path)
    const file = path === null ? null : await openFile(path, 'r').catch(() => null)
    if (!file) return no()
    try {
      const about = await file.stat()
      if (!about.isFile()) return no()
      const { size } = about
      if (size === 0) return last(yes(0))
      await child.line.send(yes(size))
      for (let at = 0; at < size; ) {
        const chunk = Buffer.allocUnsafe(Math.min(perRead, size - at))
        const { bytesRead } = await file.read(chunk, 0, chunk.length, at)
        if (bytesRead === 0) throw new Error('the file became shorter')
        at += bytesRead
        await (at < size ? child.line.send : last)(chunk.subarray(0, bytesRead))
      }
    } finally {
      await file.close()
    }
  }

  function assign(task: Task) {
    const { entry } = task.options
    const warm = [...children].find((c) => !c.busy && c.options.entry === entry && c.owner === task.owner)
    const child = warm ?? start(task.options, task.owner)
    child.busy = task
    child.rest = null
    child.proc.ref()
    child.line.hold(true)
    if (child.ready) send(child)
    else clock(child, limits.startMs, () => broken(child))
  }

  function pump() {
    for (;;) {
      const now = running()
      if (now.length >= limits.slots) return
      const held = (owner: string) => now.filter((r) => r.owner === owner).length
      const turn = [...waiting].find(([owner]) => held(owner) < Math.max(1, limits.slots - 1))
      const task = turn?.[1].shift()
      if (!turn || !task) return
      const [owner, rest] = turn
      waiting.delete(owner)
      if (rest.length) waiting.set(owner, rest)
      assign(task)
    }
  }

  function enqueue(task: Task) {
    const queue = waiting.get(task.owner) ?? []
    if (queue.length >= limits.queuePerOwner) return task.settle({ ok: false, why: 'busy' })
    queue.push(task)
    waiting.set(task.owner, queue)
    setTimeout(() => {
      const at = queue.indexOf(task)
      if (at === -1) return
      queue.splice(at, 1)
      if (queue.length === 0 && waiting.get(task.owner) === queue) waiting.delete(task.owner)
      task.settle({ ok: false, why: 'busy' })
    }, limits.queueMs).unref()
    pump()
  }

  const stop = () => {
    for (const c of [...children]) kill(c)
  }
  process.on('exit', stop)

  const whole = (given: IsolateOptions): Options => ({
    maxMemoryMb: defaultMaxMemoryMb,
    maxBytes: defaultMaxBytes,
    ...given,
    folders: (given.folders ?? []).map((f) => realpathSync(f)),
    pack: packOf(given.entry, packs),
  })

  /** One child, locked in like all others, tries what it must not be able to do. */
  async function tryOnce(files: readonly string[]): Promise<Open | null> {
    let reached = false
    const here = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open(s) {
          reached = true
          s.end()
        },
        data() {},
      },
    })
    const environment = process.platform === 'linux' ? [`/proc/${process.pid}/environ`] : []
    const targets: Targets = {
      files: [...files, import.meta.path, '/etc/passwd', ...environment],
      own: [...files, import.meta.path],
      port: here.port,
      pid: process.pid,
    }
    const r = await new Promise<Settled>((settle) => {
      const options = whole({ entry: trialEntry, timeoutMs: limits.startMs })
      const input = Buffer.from(JSON.stringify(targets))
      assign({ options, owner: '', job: 'attempts', language: original, input, files: {}, partial() {}, settle })
    }).finally(() => here.stop(true))
    for (const c of [...children]) if (c.options.entry === trialEntry) kill(c)
    if (open) return open
    if (!r.ok) return { why: 'crashed', detail: r.why }
    const leaks = [...(JSON.parse(r.value) as string[]), ...(reached ? ['tcp'] : [])]
    return leaks.length ? { why: 'leak', detail: [...new Set(leaks)].join(', ') } : null
  }

  /**
   * Whether children are locked in here, tried once before the first job. null: they are. The server calls
   * it when it starts, with files of its own that no child may read.
   */
  function check(files: readonly string[] = []): Promise<Open | null> {
    const failed = (e: unknown): Open => ({ why: 'crashed', detail: String(e) })
    checking ??= tryOnce(files)
      .catch(failed)
      .then((found) => {
        if (found?.why !== 'crashed') {
          if (found) giveUp(found)
          return open
        }
        // It says nothing about the locks: the machine may only be too busy. The next job has it tried again.
        checking = null
        console.error(text.isolate.log(found.why, found.detail))
        return found
      })
    return checking
  }

  function isolate<J extends Jobs>(given: IsolateOptions): Isolate<J> {
    const options = whole(given)
    return {
      async run<K extends keyof J & string>(job: K, owner: string, value: InputOf<J[K]>, files: JobFiles = {}) {
        const language = currentLanguage()
        type Result = JobResult<OutputOf<J[K]>, PartialOf<J[K]>>
        const input = Buffer.from(JSON.stringify(value))
        if (input.length > options.maxBytes) return { ok: false, why: 'too_large' }
        if ((await check()) || open) return { ok: false, why: 'unconfined' }
        return new Promise<Result>((resolve) => {
          let partial: string | null = null
          enqueue({
            options,
            owner,
            job,
            language,
            input,
            files,
            partial: (text) => {
              partial = text
            },
            settle: (r) => {
              try {
                if (r.ok) resolve({ ok: true, value: JSON.parse(r.value) as OutputOf<J[K]> })
                else if (partial === null) resolve(r)
                else resolve({ ...r, partial: JSON.parse(partial) as PartialOf<J[K]> })
              } catch {
                resolve({ ok: false, why: 'failed' })
              }
            },
          })
        })
      },
    }
  }

  return { isolate, check, stop, processes: () => [...children].map((c) => c.proc.pid) }
}

/** The server's isolates: every kind shares the same slots. */
export const isolates = createIsolates()
export const { isolate } = isolates
