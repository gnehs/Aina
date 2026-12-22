/**
 * Runs computation that other people's content can make arbitrarily expensive (a sheet's formulas, a
 * long Markdown parse) in child processes, so it can never block or take down the server: past its time
 * it is killed, a crash or running out of memory ends only that child, and how many run at once is
 * bounded and shared fairly between people.
 *
 * One isolate is one child entry file that calls `serve(jobs)` (serve.ts):
 *
 *   const engine = isolate<typeof jobs>({ entry: join(import.meta.dir, 'engine-child.ts'), timeoutMs: 8000 })
 *   const r = await engine.run('recalc', principalOf(session.actor), input)
 *   if (!r.ok) r.why // 'timeout' | 'crashed' | 'failed' | 'busy' | 'too_large'
 *
 * Input, partial results and output cross as JSON text: plain values only, no Map, Date or undefined.
 *
 * Child processes, not Bun workers: both stop a synchronous loop within milliseconds and start in about
 * 130 ms, but a worker shares the server's heap and address space, so running out of memory or a crash
 * in native code still ends the server. A process also gets no environment (no secrets) and a lower
 * scheduling priority. The price is about 20 ms per 10 MB moved each way.
 */
import { availableParallelism } from 'node:os'

export type FailureReason = 'timeout' | 'crashed' | 'failed' | 'busy' | 'too_large'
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
  /** Longest input and output, in characters of JSON. */
  readonly maxChars?: number
}
export type Isolate<J extends Jobs> = {
  /**
   * Runs one job. `owner` is who the work is done for (principalOf the caller): no owner may hold every
   * slot, and waiting owners take turns.
   */
  run<K extends keyof J & string>(
    job: K,
    owner: string,
    input: InputOf<J[K]>,
  ): Promise<JobResult<OutputOf<J[K]>, PartialOf<J[K]>>>
}

export type ToChild = { readonly id: number; readonly job: string; readonly input: string }
export type FromChild =
  | { readonly type: 'ready' }
  | { readonly type: 'partial'; readonly id: number; readonly value: string }
  | { readonly type: 'done'; readonly id: number; readonly value: string; readonly rssMb: number }
  | { readonly type: 'failed'; readonly id: number; readonly message: string }

type Limits = {
  /** Jobs running at once, over every isolate. */
  readonly slots: number
  /** Jobs one owner may have waiting; more are refused as busy. */
  readonly queuePerOwner: number
  /** How long a job waits for a slot before it is refused as busy. */
  readonly queueMs: number
  /** How long an unused child stays warm. */
  readonly idleMs: number
}
/** At least two, so one owner's job never keeps everyone else waiting even on a single core. */
export const defaultLimits: Limits = {
  slots: Math.min(4, Math.max(2, availableParallelism() - 1)),
  queuePerOwner: 16,
  queueMs: 10_000,
  idleMs: 300_000,
}
const defaultMaxMemoryMb = 1024
const defaultMaxChars = 64 * 1024 * 1024
/** Loading a child's modules on a slow or busy machine. */
const startMs = 20_000

type Settled = { ok: true; value: string } | { ok: false; why: FailureReason }
type Task = {
  readonly options: Required<IsolateOptions>
  readonly owner: string
  readonly job: string
  readonly input: string
  readonly partial: (value: string) => void
  readonly settle: (r: Settled) => void
}
type Child = {
  readonly proc: Bun.Subprocess
  readonly options: Required<IsolateOptions>
  ready: boolean
  /** The job it is on, or null when it waits warm in `idle`. */
  busy: { readonly id: number; readonly task: Task } | null
  timer: ReturnType<typeof setTimeout> | null
}

export function createIsolates(overrides: Partial<Limits> = {}) {
  const limits = { ...defaultLimits, ...overrides }
  const children = new Set<Child>()
  /** Waiting tasks by owner. Map order is whose turn is next: an owner served goes to the back. */
  const waiting = new Map<string, Task[]>()
  let nextId = 1

  const running = () => [...children].flatMap((c) => c.busy ?? [])

  function start(options: Required<IsolateOptions>): Child {
    const proc = Bun.spawn([process.execPath, '--no-env-file', options.entry, String(options.maxMemoryMb)], {
      cwd: import.meta.dir,
      env: { NODE_ENV: process.env.NODE_ENV ?? 'production' },
      stdio: ['ignore', 'ignore', 'inherit'],
      serialization: 'advanced',
      ipc: (message) => received(child, message as FromChild),
      onExit: () => {
        children.delete(child)
        finish(child, { ok: false, why: 'crashed' })
      },
    })
    const child: Child = { proc, options, ready: false, busy: null, timer: null }
    children.add(child)
    return child
  }

  function kill(child: Child) {
    children.delete(child)
    if (child.timer) clearTimeout(child.timer)
    child.proc.kill('SIGKILL')
  }

  function clock(child: Child, ms: number, expired: () => void) {
    if (child.timer) clearTimeout(child.timer)
    child.timer = setTimeout(expired, ms)
  }

  /** Ends the child's job and gives its slot to the next one waiting. */
  function finish(child: Child, result: Settled) {
    const { busy } = child
    if (!busy) return
    child.busy = null
    busy.task.settle(result)
    if (children.has(child)) {
      clock(child, limits.idleMs, () => kill(child))
      child.timer?.unref()
      child.proc.unref()
    }
    pump()
  }

  function send(child: Child) {
    if (!child.busy) return
    const { id, task } = child.busy
    clock(child, task.options.timeoutMs, () => {
      kill(child)
      finish(child, { ok: false, why: 'timeout' })
    })
    child.proc.send({ id, job: task.job, input: task.input } satisfies ToChild)
  }

  function received(child: Child, m: FromChild) {
    if (m.type === 'ready') {
      child.ready = true
      send(child)
      return
    }
    if (child.busy?.id !== m.id) return
    if (m.type === 'partial') child.busy.task.partial(m.value)
    else if (m.type === 'failed') {
      console.error(`isolate ${child.options.entry}: ${child.busy.task.job} failed: ${m.message}`)
      // Whatever state the failure left behind goes with the process.
      kill(child)
      finish(child, { ok: false, why: 'failed' })
    } else {
      // A child that keeps growing is replaced before the next job has less room than the first.
      if (m.rssMb > child.options.maxMemoryMb / 2) kill(child)
      if (m.value.length > child.options.maxChars) finish(child, { ok: false, why: 'too_large' })
      else finish(child, { ok: true, value: m.value })
    }
  }

  function assign(task: Task) {
    const warm = [...children].find((c) => !c.busy && c.options.entry === task.options.entry)
    const child = warm ?? start(task.options)
    child.busy = { id: nextId++, task }
    child.proc.ref()
    if (child.ready) send(child)
    else
      clock(child, startMs, () => {
        kill(child)
        finish(child, { ok: false, why: 'crashed' })
      })
  }

  function pump() {
    for (;;) {
      const now = running()
      if (now.length >= limits.slots) return
      const held = (owner: string) => now.filter((r) => r.task.owner === owner).length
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

  function isolate<J extends Jobs>(given: IsolateOptions): Isolate<J> {
    const options = { maxMemoryMb: defaultMaxMemoryMb, maxChars: defaultMaxChars, ...given }
    return {
      run<K extends keyof J & string>(job: K, owner: string, input: InputOf<J[K]>) {
        type Result = JobResult<OutputOf<J[K]>, PartialOf<J[K]>>
        return new Promise<Result>((resolve) => {
          const text = JSON.stringify(input)
          if (text.length > options.maxChars) return resolve({ ok: false, why: 'too_large' })
          let partial: string | null = null
          enqueue({
            options,
            owner,
            job,
            input: text,
            partial: (value) => {
              partial = value
            },
            settle: (r) => {
              if (r.ok) resolve({ ok: true, value: JSON.parse(r.value) as OutputOf<J[K]> })
              else if (partial === null) resolve(r)
              else resolve({ ...r, partial: JSON.parse(partial) as PartialOf<J[K]> })
            },
          })
        })
      },
    }
  }

  return { isolate, stop, processes: () => [...children].map((c) => c.proc.pid) }
}

/** The server's isolates: every kind shares the same slots. */
export const { isolate } = createIsolates()
