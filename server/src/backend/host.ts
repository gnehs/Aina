/**
 * The backend program (docs/decisions/28): one process for each version of an app and person, started when
 * a request comes and ended two seconds after the last, within limits, behind one Unix socket. It knows
 * apps and people by name only: who may do what is decided in aina, on each call a process makes.
 *
 * A run is one request or one scheduled call. It waits in line, has a place in a process until its answer is
 * out, then gets its time for `waitUntil`, and is over. Only while it is not over may it ask anything of aina.
 */
import { backendWords } from '../core/text-programs'
import { announcer, nothingTold, type Told } from '../programs/config'
import { type Handlers, serveProgram } from '../programs/serve'
import type { RunRecord, UnitKey } from './contract'
import { createLine } from './line'
import type { FromProcess } from './pipe'
import type { Events, Requests, RunFailed } from './protocol'
import {
  type Boxed,
  type Ended,
  NotStarted,
  type Obstacle,
  type ProcessLimits,
  type Sandbox,
  temporaryCap,
} from './sandbox'

/** What an admin may change while the program runs. */
export type Live = {
  readonly on: boolean
  readonly process: ProcessLimits
  /** Requests one process handles at once. */
  readonly perProcess: number
  readonly perApp: number
  readonly total: number
  readonly queueMs: number
  readonly answerMs: number
  readonly streamMs: number
  readonly afterMs: number
  readonly scheduledMs: number
  readonly timeZone: string | null
  /** Bytes kept here for one person, of their requests and of answers their processes have not read yet. */
  readonly keptEach: number
  /** How long a process without anything to do stays for the next request. */
  readonly idleMs: number
}
export type HostConfig = {
  readonly socket: string
  /** The settings, with what aina told last. */
  readonly read: (told: Told) => Live
}

/** How long a turn that has come waits before a place is made for it, and then before another is. */
const turnMs = 500
/** A program that loads longer than this is not tried out. */
const loadMs = 10_000
/** Calls of `env` one process may have under way. */
const callsAtOnce = 32
/** What may wait for aina to read it before processes are told to wait. */
const maxBehind = 64 * 1024 * 1024
/** What one person may have waiting. */
const waitingEach = 200
/** What the requests of everyone may come to that no process has yet. */
const keptBodies = 128 * 1024 * 1024
const maxOutput = 64 * 1024
/** For each request a process may handle at once, how many may be under way in all, with those in `waitUntil`. */
const afterEach = 5

type Work =
  | {
      readonly kind: 'fetch'
      readonly method: string
      readonly path: string
      readonly headers: Requests['fetch']['in']['headers']
      /** Let go once the process has it. */
      body: Uint8Array | null
    }
  | { readonly kind: 'scheduled'; readonly cron: string; readonly scheduledTime: number }
  /** Only loads the program: `try_out`. */
  | { readonly kind: 'load'; readonly source: Uint8Array; readonly said: (failed: RunFailed | null) => void }

type Run = {
  readonly id: string
  /** null for a program that is only tried out. */
  readonly unit: UnitKey | null
  /** Which processes may take it. */
  readonly key: string
  readonly app: string
  readonly share: string
  readonly work: Work
  readonly startedAt: number
  phase: 'waiting' | 'placed' | 'answering' | 'after' | 'over'
  process: Process | null
  timer: ReturnType<typeof setTimeout> | null
  status: number | null
  failure: RunFailed | null
  output: string
  /** When a process was last told to take no more, so that this one gets a place. */
  madeRoomAt: number
  /** What its process had used when it was given the run. */
  cpuAt: number
  /** A piece of the answer is on its way. */
  pulling: boolean
}

type Process = {
  readonly id: number
  readonly key: string
  readonly app: string
  readonly share: string
  readonly unit: UnitKey | null
  box: Boxed | null
  loaded: boolean
  readonly runs: Set<Run>
  /** Calls of `env` under way, by the process's own number for them. */
  readonly calls: Map<number, { readonly run: Run; pulled: boolean }>
  /** Bytes it was sent and has not read. */
  unread: number
  /** It takes no new runs, and ends as soon as it has none. */
  retired: boolean
  readonly since: number
  idle: ReturnType<typeof setTimeout> | null
  idleSince: number
  starting: Promise<void>
  closing: Promise<void> | null
  readonly gone: PromiseWithResolvers<void>
}

export const unitId = (u: UnitKey) => JSON.stringify([u.app, u.build, u.who, u.mode])
const bytesOf = (run: Run) => (run.work.kind === 'fetch' ? (run.work.body?.length ?? 0) : 0)

export async function startHost(config: HostConfig, sandbox: Sandbox, log: (message: string) => void = console.error) {
  let told = nothingTold
  let live = config.read(told)
  const processes = new Set<Process>()
  /** Ended and in no place any more, but something they started could not be stopped yet. */
  const leaving = new Set<Process>()
  const line = createLine<Run>()
  const runs = new Map<string, Run>()
  /** Units that are being ended at once: nothing new starts for them until they are. */
  const ending = new Set<string>()
  let count = 0
  let obstacle: Obstacle | null = await sandbox.check()
  const broken = obstacle !== null
  /** The limits that were last tried, and the try that is under way. Nothing is placed while one is. */
  let tried = ''
  let trying: Promise<void> = Promise.resolve()
  let testing = 0
  /** The program is on its way out: nothing starts any more. */
  let stopping = false

  const problem = (): string | null => {
    if (!live.on) return backendWords.off
    return obstacle && backendWords[obstacle.problem]
  }
  const announce = announcer(log, () => {
    const why = problem()
    return why ? `backend program: not offered, ${why} ${obstacle?.detail ?? ''}`.trim() : 'backend program ready'
  })

  const emit = <N extends keyof Events>(event: N, value: Events[N], body?: Uint8Array) =>
    server.emit({ event, value } as Parameters<typeof server.emit>[0], body)

  // ——— Runs ———

  /** Once each: nothing of the run is asked afterwards, and its record goes out. */
  function finish(run: Run, failed: RunFailed | null = null, finished = true) {
    if (run.phase === 'over') return
    const was = run.phase
    run.phase = 'over'
    if (run.timer) clearTimeout(run.timer)
    line.remove(run)
    runs.delete(run.id)
    run.failure ??= failed
    const p = run.process
    const used = p?.box?.used() ?? null
    if (p) {
      for (const [call, c] of p.calls) {
        if (c.run !== run) continue
        p.calls.delete(call)
        emit('env_cancel', { call: `${p.id}.${call}` })
        p.box?.send({ t: 'answer', call, answer: { kind: 'failed', code: 'over', message: '' } })
        p.box?.send({ t: 'piece', call, last: true, failed: true })
      }
      p.runs.delete(run)
    }
    const { work, unit } = run
    if (work.kind === 'load') {
      work.said(run.failure)
    } else if (unit) {
      const cut = run.failure ?? { code: 'crashed' as const, detail: 'it ended before it answered' }
      if (work.kind === 'fetch' && (was === 'waiting' || was === 'placed')) {
        emit('answered', { run: run.id, answer: { failed: cut } })
      }
      if (was === 'answering') emit('piece', { run: run.id, last: true, failed: cut })
      const record: RunRecord = {
        unit,
        what:
          work.kind === 'fetch'
            ? { kind: 'fetch', method: work.method, path: work.path.split('?', 1)[0] ?? '' }
            : { kind: 'scheduled' },
        startedAt: new Date(run.startedAt).toISOString(),
        ms: Date.now() - run.startedAt,
        status: run.status,
        failure: run.failure,
        finished,
        cpuMs: used && Math.max(0, Math.round(used.cpuMs - run.cpuAt)),
        memoryMb: used && Math.round(used.peakMb),
        output: run.output,
      }
      emit('ran', { run: run.id, record })
    }
    if (p && !p.closing && !p.runs.size) rest(p)
    dispatch()
  }

  const after = (run: Run, ms: number, then: () => void) => {
    if (run.timer) clearTimeout(run.timer)
    run.timer = setTimeout(then, Math.max(0, ms))
  }
  /** It took too long, and its process with it: there is no other way to stop what it does. */
  function outOfTime(run: Run) {
    const p = run.process
    finish(run, { code: 'timeout', detail: run.work.kind === 'load' ? 'it did not load in time' : '' })
    if (p) fail(p, { code: 'crashed', detail: 'another request in this process ran out of time' })
  }
  /** The answer is out, or nobody wants it: its place is free, and `waitUntil` has its time. */
  function answerDone(run: Run) {
    run.phase = 'after'
    run.pulling = false
    after(run, live.afterMs, () => finish(run, null, false))
    dispatch()
  }

  const sum = (all: Iterable<number>) => [...all].reduce((n, x) => n + x, 0)
  const keptFor = (share: string) =>
    sum([...runs.values()].map((r) => (r.share === share ? bytesOf(r) : 0))) +
    sum([...processes].map((p) => (p.share === share ? p.unread : 0)))

  function accept(run: Run) {
    runs.set(run.id, run)
    const why = problem()
    // While the locks are being tried, what was found before may no longer hold.
    if (why && !testing) return finish(run, { code: 'unavailable', detail: why })
    // This one is among `runs` already.
    const tooMuch = keptFor(run.share) > live.keptEach || sum([...runs.values()].map(bytesOf)) > keptBodies
    if (stopping || ending.has(run.key) || line.of(run.share) >= waitingEach || (bytesOf(run) && tooMuch)) {
      return finish(run, { code: 'busy', detail: '' })
    }
    line.push(run.share, run)
    after(run, live.queueMs, () => finish(run, { code: 'busy', detail: '' }))
    dispatch()
  }

  // ——— Places ———

  const current = (key: string) => [...processes].find((p) => p.key === key && !p.retired)
  const active = (p: Process) => [...p.runs].filter((r) => r.phase !== 'after').length
  /** How many processes there can really be. What one person and one app may have goes by this. */
  const places = () => Math.min(live.total, sandbox.most())
  /** Half, so that there is something left for the next, however many apps they open. */
  const personFull = (share: string) =>
    [...processes].filter((p) => p.share === share).length >= Math.ceil(places() / 2)
  /** What is set, and never all there are. */
  const appFull = (app: string) =>
    [...processes].filter((p) => p.app === app).length >= Math.min(live.perApp, Math.max(1, places() - 1))

  function fits(run: Run) {
    const p = current(run.key)
    if (p) return active(p) < live.perProcess && p.runs.size < live.perProcess * afterEach
    return processes.size < places() && !personFull(run.share) && !appFull(run.app)
  }

  /** The processes one of which has to end before `run` gets one of its own. */
  function inTheWay(run: Run): Process[] {
    const all = [...processes]
    const theirs = personFull(run.share) ? all.filter((p) => p.share === run.share) : all
    const both = appFull(run.app) ? theirs.filter((p) => p.app === run.app) : theirs
    // Both are full, and of different processes: one after the other.
    return both.length ? both : theirs
  }

  let dispatching = false
  let nextTurn: ReturnType<typeof setTimeout> | null = null
  const turn = () => Math.min(turnMs, live.queueMs / 2)
  /** Gives places to whoever waits and fits, and frees one when only an idle process is in someone's way. */
  function dispatch() {
    if (dispatching || testing) return
    dispatching = true
    try {
      // Found out while they waited.
      const why = problem()
      if (why) for (const run of line.all()) finish(run, { code: 'unavailable', detail: why })
      for (let run = line.take(fits); run; run = line.take(fits)) place(run)
      makeRoom()
      // One at a time: when it is gone, this looks again.
      if ([...processes].some((p) => p.closing)) return
      for (const run of line.all()) {
        if (current(run.key)) continue
        const idle = inTheWay(run)
          .filter((p) => !p.runs.size)
          .sort((a, b) => a.idleSince - b.idleSince)[0]
        if (idle) return void close(idle)
      }
    } finally {
      dispatching = false
      // Turns come with time too, not only when something ends.
      if (nextTurn) clearTimeout(nextTurn)
      nextTurn = line.all().length ? setTimeout(dispatch, turn()) : null
    }
  }

  /**
   * Someone's turn has come and every place is kept by processes that always have more to do: the one that
   * has had its place longest takes no more. That one may still be long at what it has, so the next follows
   * after another turn. Whoever only waits for a full process of their own holds up nobody.
   */
  function makeRoom() {
    const now = Date.now()
    for (const run of line.firsts((r) => !current(r.key))) {
      if (now - Math.max(run.startedAt, run.madeRoomAt) < turn()) continue
      const oldest = inTheWay(run)
        .filter((p) => !p.retired && now - p.since >= turn())
        .sort((a, b) => a.since - b.since)[0]
      if (!oldest) continue
      run.madeRoomAt = now
      oldest.retired = true
      if (!oldest.runs.size) void close(oldest)
    }
  }

  function place(run: Run) {
    const p = current(run.key) ?? begin(run)
    if (p.idle) clearTimeout(p.idle)
    p.idle = null
    p.runs.add(run)
    run.process = p
    run.phase = 'placed'
    const { kind } = run.work
    const ms = kind === 'load' ? loadMs : kind === 'scheduled' ? live.scheduledMs : live.answerMs
    after(run, ms, () => outOfTime(run))
    if (p.loaded) give(p, run)
  }

  function give(p: Process, run: Run) {
    const { work, id } = run
    run.cpuAt = p.box?.used()?.cpuMs ?? 0
    if (work.kind === 'fetch') {
      const { method, path, headers, body } = work
      p.box?.send({ t: 'fetch', run: id, method, path, headers, hasBody: body !== null }, body ?? undefined)
      work.body = null
    } else if (work.kind === 'scheduled') {
      p.box?.send({ t: 'scheduled', run: id, cron: work.cron, scheduledTime: work.scheduledTime })
    }
  }

  /** Programs aina was asked for, by the run that asked, and for which process. */
  const wanted = new Map<string, PromiseWithResolvers<Uint8Array> & { readonly process: Process }>()

  function begin(first: Run): Process {
    const p: Process = {
      id: ++count,
      key: first.key,
      app: first.app,
      share: first.share,
      unit: first.unit,
      box: null,
      loaded: false,
      runs: new Set(),
      calls: new Map(),
      unread: 0,
      retired: false,
      since: Date.now(),
      idle: null,
      idleSince: Date.now(),
      starting: Promise.resolve(),
      closing: null,
      gone: Promise.withResolvers<void>(),
    }
    processes.add(p)
    const { work, id } = first
    let source: Promise<Uint8Array>
    if (work.kind === 'load') source = Promise.resolve(work.source)
    else {
      const asked = Promise.withResolvers<Uint8Array>()
      wanted.set(id, { ...asked, process: p })
      emit('want', { run: id })
      source = asked.promise
    }
    const limits = live.process
    const { timeZone } = live
    p.starting = (async () => {
      const code = await source
      if (p.closing) return
      p.box = await sandbox.start(
        { source: code, limits, timeZone },
        {
          said: (m, body) => said(p, m, body),
          unread: (bytes) => {
            p.unread = bytes
          },
          broken: () => fail(p, { code: 'crashed', detail: 'it said what no process of ours says' }),
          printed: (text) => printed(p, null, text),
          gone: (how) => {
            if (!p.closing) fail(p, { code: 'crashed', detail: how })
          },
        },
      )
      p.box.send({ t: 'load', file: p.box.file })
    })()
    p.starting.catch((e) => {
      const why = e instanceof Error ? e.message : String(e)
      if (!p.closing) log(`backend: a process did not start: ${why}`)
      fail(p, { code: 'crashed', detail: why })
    })
    // Given up when the process is closed before it was.
    void p.gone.promise.then(() => wanted.delete(id))
    return p
  }

  function rest(p: Process) {
    p.idleSince = Date.now()
    if (p.retired) return void close(p)
    p.idle = setTimeout(() => void close(p), live.idleMs)
  }

  function close(p: Process): Promise<void> {
    if (p.closing) return p.closing
    p.retired = true
    if (p.idle) clearTimeout(p.idle)
    // Set before the runs are finished, which may come back here.
    const done = Promise.withResolvers<void>()
    p.closing = done.promise
    void (async () => {
      for (const run of [...p.runs]) finish(run, { code: 'crashed', detail: 'the process was ended' })
      // Still on the way: what it starts is ended too, also when it comes to nothing.
      let left: Ended['left'] = null
      await p.starting.catch((e) => {
        if (e instanceof NotStarted) left = e.left
      })
      const ended = await p.box?.end().catch((e): Ended => {
        log(`backend: ${e instanceof Error ? e.message : String(e)}`)
        return { left: null }
      })
      left ??= ended?.left ?? null
      if (left) leaving.add(p)
      processes.delete(p)
      done.resolve()
      dispatch()
      await left
      leaving.delete(p)
      p.gone.resolve()
      dispatch()
    })()
    // What waits for a program that never comes would wait for good.
    for (const asked of wanted.values()) if (asked.process === p) asked.reject(new Error('gone'))
    return done.promise
  }

  function fail(p: Process, why: RunFailed) {
    for (const run of [...p.runs]) finish(run, why)
    void close(p)
  }

  // ——— What a process says ———

  function printed(p: Process, run: string | null, text: string) {
    const mine = [...p.runs].filter((r) => run === null || r.id === run)
    for (const r of mine) r.output += text.slice(0, Math.max(0, maxOutput - r.output.length))
  }

  const refuse = (p: Process, call: number, code: string, message = '') =>
    p.box?.send({ t: 'answer', call, answer: { kind: 'failed', code, message } })

  function said(p: Process, m: FromProcess, body: Buffer) {
    if (p.closing) return
    const lied = () => fail(p, { code: 'crashed', detail: 'it said what no process of ours says' })
    if (m.t === 'loaded') {
      if (m.error !== null) return fail(p, { code: 'threw', detail: m.error })
      p.loaded = true
      for (const run of [...p.runs]) {
        if (run.work.kind !== 'load') give(p, run)
        else {
          p.retired = true
          finish(run)
        }
      }
      return
    }
    if (m.t === 'ready') return lied()
    if (m.t === 'log') return printed(p, m.run, m.text)
    if (m.t === 'env_pull' || m.t === 'env_cancel') {
      const c = p.calls.get(m.call)
      if (!c) return
      if (m.t === 'env_cancel') {
        p.calls.delete(m.call)
        return emit('env_cancel', { call: `${p.id}.${m.call}` })
      }
      if (c.pulled) return lied()
      c.pulled = true
      return emit('env_pull', { call: `${p.id}.${m.call}` })
    }
    const run = runs.get(m.run)
    const mine = run && run.process === p ? run : null
    if (m.t === 'env') {
      // A run that is over, also one that was never this process's.
      if (!mine) return refuse(p, m.call, 'over')
      if (p.calls.has(m.call)) return lied()
      // Also when aina is behind with what it was already asked.
      if (p.calls.size >= callsAtOnce || server.behind() > maxBehind) {
        return refuse(p, m.call, 'busy', backendWords.tooManyCalls)
      }
      p.calls.set(m.call, { run: mine, pulled: false })
      return emit('env', { run: mine.id, call: `${p.id}.${m.call}`, asked: m.asked }, body)
    }
    // Its run may have been given up on meanwhile.
    if (!mine) return
    const { work } = mine
    if (m.t === 'done') return finish(mine)
    if (m.t === 'threw') {
      mine.failure ??= { code: 'threw', detail: m.detail }
      printed(p, mine.id, `${m.detail}\n`)
      if (work.kind !== 'fetch') return
      if (mine.phase === 'placed') emit('answered', { run: mine.id, answer: { failed: mine.failure } })
      else if (mine.phase === 'answering') emit('piece', { run: mine.id, last: true, failed: mine.failure })
      else return
      return answerDone(mine)
    }
    if (m.t === 'head') {
      if (work.kind !== 'fetch' || mine.phase === 'answering') return lied()
      if (mine.phase !== 'placed') return
      mine.phase = 'answering'
      mine.status = m.status
      after(mine, live.streamMs - (Date.now() - mine.startedAt), () => outOfTime(mine))
      return emit('answered', { run: mine.id, answer: { status: m.status, headers: m.headers } })
    }
    // A piece that was on its way when nobody wanted it any more.
    if (mine.phase === 'after') return
    if (mine.phase !== 'answering' || !mine.pulling) return lied()
    mine.pulling = false
    emit('piece', { run: mine.id, last: m.last, failed: null }, body)
    if (m.last) answerDone(mine)
  }

  // ——— Trying the locks and the limits ———

  function failedTrial(detail: string): Obstacle {
    const found = detail.match(/\b(no_network|not_apart):/)?.[1] as 'no_network' | 'not_apart' | undefined
    return { problem: found ?? 'cannot_start', detail }
  }
  /** Opens one process with the limits as they are now, which also looks around from inside. */
  async function look(limits: ProcessLimits): Promise<Obstacle | null> {
    const { source, done } = sandbox.trial()
    const loaded = Promise.withResolvers<string | null>()
    let box: Boxed | null = null
    const timer = setTimeout(() => loaded.resolve('it did not load in time'), loadMs)
    try {
      box = await sandbox.start(
        { source, limits, timeZone: null },
        {
          said: (m) => m.t === 'loaded' && loaded.resolve(m.error),
          unread: () => undefined,
          broken: () => loaded.resolve('it said what no process of ours says'),
          printed: () => undefined,
          gone: (how) => loaded.resolve(how),
        },
      )
      box.send({ t: 'load', file: box.file })
      const error = await loaded.promise
      return error === null ? null : failedTrial(error)
    } finally {
      clearTimeout(timer)
      try {
        await box?.end()
      } finally {
        done()
      }
    }
  }
  /** Also getting ready to try, or clearing up after it, may go wrong: with no room left, for one. */
  const trial = (limits: ProcessLimits) =>
    look(limits).catch((e) => failedTrial(e instanceof Error ? e.message : String(e)))

  function tryLimits(): Promise<void> {
    const wantedNow = JSON.stringify(live.process)
    if (broken || stopping || !live.on || wantedNow === tried) return trying
    tried = wantedNow
    testing++
    const limits = live.process
    trying = trying.then(async () => {
      obstacle = await trial(limits)
      // Tried again the next time it is asked: the machine may only have been busy.
      if (obstacle?.problem === 'cannot_start') tried = ''
      testing--
      announce()
      dispatch()
    })
    return trying
  }

  // ——— Limits, looked at once a second ———

  const checkLimits = () => {
    for (const p of processes) {
      if (p.closing || !p.box) continue
      const usage = p.box.usage()
      const temporary = p.box.temporary()
      if (temporary && (temporary.bytes > temporaryCap.bytes || temporary.entries > temporaryCap.entries)) {
        fail(p, { code: 'crashed', detail: 'it filled its folder for temporary files' })
      } else if (usage && usage.memoryMb > live.process.memoryMb) {
        fail(p, { code: 'crashed', detail: 'it used more memory than it may' })
      } else if (usage && usage.cpuMs > live.process.cpuSeconds * 1000) {
        // The kernel's own limit on Linux, and the only one on a Mac.
        fail(p, { code: 'crashed', detail: 'it used more CPU time than it may' })
      } else if (usage && usage.cpuMs > live.process.cpuSeconds * 500) {
        // Half used: what comes next gets a process with all of its time.
        p.retired = true
        if (!p.runs.size) void close(p)
        dispatch()
      }
    }
  }
  const watch = setInterval(() => {
    try {
      checkLimits()
    } catch (e) {
      // Looked at again in a second. It must not end the program, and everyone's processes with it.
      log(`backend: limits: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, 1_000)

  // ——— aina ———

  /** Resolves once nothing of them runs. */
  async function end(which: (p: { key: string }) => boolean, graceMs: number, keys: readonly string[]) {
    for (const key of keys) ending.add(key)
    try {
      for (const run of line.all()) if (which(run)) finish(run, { code: 'busy', detail: '' })
      const theirs = [...processes, ...leaving].filter(which)
      const timers = theirs.map((p) => {
        p.retired = true
        if (graceMs <= 0 || !p.runs.size) void close(p)
        return setTimeout(() => void close(p), Math.max(0, graceMs))
      })
      await Promise.all(theirs.map((p) => p.gone.promise))
      for (const t of timers) clearTimeout(t)
    } finally {
      for (const key of keys) ending.delete(key)
    }
  }
  /** Does not wait for what cannot be stopped: aina could never connect again. */
  async function endAll() {
    for (const run of line.all()) finish(run, { code: 'busy', detail: '' })
    await Promise.all([...processes].map(close))
  }

  const newRun = (id: string, unit: UnitKey | null, share: string, work: Work): Run => ({
    id,
    unit,
    key: unit ? unitId(unit) : `load ${id}`,
    app: unit?.app ?? '',
    share,
    work,
    startedAt: Date.now(),
    phase: 'waiting',
    process: null,
    timer: null,
    status: null,
    failure: null,
    output: '',
    madeRoomAt: 0,
    cpuAt: 0,
    pulling: false,
  })

  /** The call of a process behind aina's name for it. */
  function callOf(name: string) {
    const [process = 0, call = 0] = name.split('.').map(Number)
    const p = [...processes].find((q) => q.id === process)
    const c = p?.calls.get(call)
    return p && c ? { p, call, c } : null
  }

  const handlers: Handlers<Requests> = {
    async hello() {
      await tryLimits()
      return { problem: problem() }
    },
    configure(now) {
      told = now
      live = config.read(told)
      announce()
      if (!live.on) void endAll()
      // Not waited for: what comes next is heard meanwhile, and `hello` waits for it.
      void tryLimits()
      dispatch()
      return {}
    },
    fetch({ run, unit, share, method, path, headers, hasBody }, body) {
      const work: Work = { kind: 'fetch', method, path, headers, body: hasBody ? new Uint8Array(body) : null }
      accept(newRun(run, unit, share, work))
      return {}
    },
    scheduled({ run, unit, share, cron, scheduledTime }) {
      accept(newRun(run, unit, share, { kind: 'scheduled', cron, scheduledTime }))
      return {}
    },
    async try_out(_, body) {
      await tryLimits()
      const answer = Promise.withResolvers<{ failed: RunFailed | null }>()
      const said = (failed: RunFailed | null) => answer.resolve({ failed })
      accept(newRun(crypto.randomUUID(), null, '', { kind: 'load', source: new Uint8Array(body), said }))
      return answer.promise
    },
    give({ run, failed }, body) {
      const asked = wanted.get(run)
      wanted.delete(run)
      if (failed) asked?.reject(new Error('the program could not be read'))
      else asked?.resolve(new Uint8Array(body))
      return {}
    },
    take({ run }) {
      const r = runs.get(run)
      if (!r) emit('piece', { run, last: true, failed: { code: 'crashed', detail: 'the run is over' } })
      else if (r.phase === 'answering' && !r.pulling) {
        r.pulling = true
        r.process?.box?.send({ t: 'pull', run })
      }
      return {}
    },
    drop({ run }) {
      const r = runs.get(run)
      if (r?.work.kind !== 'fetch' || r.phase === 'after') return {}
      const unsent = r.phase === 'waiting' || !r.process?.loaded
      // Nothing of the program has begun for it: there is nothing to wait for.
      if (unsent) finish(r, { code: 'timeout', detail: 'whoever asked is gone' })
      else {
        r.process?.box?.send({ t: 'cancel', run })
        // Whoever asked wants no answer, so none is sent.
        answerDone(r)
      }
      return {}
    },
    env_answer({ call, answer }) {
      const found = callOf(call)
      if (!found) return {}
      if (answer.kind === 'value' && keptFor(found.p.share) > live.keptEach) {
        refuse(found.p, found.call, 'busy', backendWords.answersUnread)
      } else found.p.box?.send({ t: 'answer', call: found.call, answer })
      if (answer.kind !== 'response') found.p.calls.delete(found.call)
      return {}
    },
    env_piece({ call, last, failed }, body) {
      const found = callOf(call)
      if (!found) return {}
      found.c.pulled = false
      found.p.box?.send({ t: 'piece', call: found.call, last, failed }, body)
      if (last || failed) found.p.calls.delete(found.call)
      return {}
    },
    units() {
      // A process that is idle has no run, and one who waits has no process.
      const all = [...line.all(), ...processes, ...leaving]
      return { units: [...new Map(all.flatMap((x) => (x.unit ? [[x.key, x.unit] as const] : []))).values()] }
    },
    async end({ units, graceMs }) {
      const keys = units.map(unitId)
      // With time to finish, a version that is back meanwhile starts in a process of its own.
      await end((x) => keys.includes(x.key), graceMs, graceMs > 0 ? [] : keys)
      return {}
    },
  }

  const server = await serveProgram<Requests, Events>({
    socket: config.socket,
    handlers,
    async onGone() {
      for (const asked of wanted.values()) asked.reject(new Error('aina is gone'))
      wanted.clear()
      await endAll()
    },
    log,
  })
  void tryLimits()
  announce()

  return {
    whenDisconnected: server.whenDisconnected,
    kill: () => sandbox.kill(),
    async stop() {
      clearInterval(watch)
      stopping = true
      await endAll()
      // The process the limits are tried with is none of those.
      await trying
      server.close()
      sandbox.kill()
    },
  }
}
