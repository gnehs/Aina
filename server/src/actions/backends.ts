/**
 * aina's side of the servers of apps (docs/decisions/28): a request is let in here and handed to whatever
 * runs programs (backend/contract.ts), and everything that program then asks for is decided here, from
 * the start, as the person whose request it is. The runner only keeps programs apart.
 */
import type { LeftOut } from '../apps/runs'
import type { Apps } from '../apps/service'
import {
  type BackendAnswer,
  type BackendRequest,
  type BackendRunner,
  type Env,
  type EnvAnswer,
  type EnvCall,
  type HeaderList,
  RunFailure,
  type RunFailureCode,
  type RunRecord,
  type Unit,
  type UnitKey,
} from '../backend/contract'
import { principalOf, type Session, type Stop } from '../core/actor'
import { type AppPlace, pathOf } from '../core/app-places'
import type { ServerCaller } from '../core/apps'
import { fail, notFound } from '../core/errors'
import type { FileId, NodeId, ProjectId } from '../core/ids'
import { FileIdSchema } from '../core/schema'
import { speaking } from '../core/speaking'
import { untilCut } from '../core/streams'
import { text } from '../core/text'
import type { AppConnections } from './app-connections'
import type { ActionDef } from './define'
import { mutates } from './define'
import type { ServedFile } from './files'
import type { Invoke } from './invoke'

const t = text.apps.backend
/** Why something was changed, in the history, when no person was there to change it. */
const reasonOf = (by: 'agent' | 'automation') => (by === 'agent' ? text.apps.trying : text.apps.byItself)

/** For adapters/, which reach the runner only through here. */
export type { BackendAnswer, HeaderList }

type ServedApps = Pick<Apps['web'], 'at' | 'during' | 'me' | 'prepareDev'>
type ServedApp = NonNullable<ReturnType<ServedApps['at']>>

/**
 * Why a request is broken off: they may not open the app any more, a person took over the agent's tab, or its
 * process ends for a reason that is not theirs.
 */
type Cut = 'not_found' | 'held' | 'busy'

export type Served =
  | { readonly ok: true; readonly answer: BackendAnswer }
  | {
      readonly ok: false
      /**
       * `held`: a person took over the agent's tab; nothing it sends may change anything meanwhile.
       * `build`: the server in development does not build.
       */
      readonly why: RunFailureCode | 'not_found' | 'updated' | 'held' | 'build'
      /** Whether the program may have done something already, so that doing it again could do it twice. */
      readonly began: boolean
      /** What the program said, with places in its source. Only for those who may develop the app. */
      readonly detail: string
      /** Only those places, which is all that may be written down: what it said can hold anybody's data. */
      readonly places: readonly string[]
    }

type Failed = Extract<Served, { ok: false }>

/** Whose run it is, and of which app and version. */
type RunFor = {
  readonly caller: ServerCaller
  readonly place: AppPlace
  /** The tab of an agent's browser it came from. */
  readonly trial: { readonly mayWrite: () => boolean; readonly byPerson: () => boolean } | null
}
export type BackendAsk = RunFor & { readonly request: BackendRequest }
export type ScheduledAsk = RunFor & {
  /** As the program is given it: five fields, and the time it was due in milliseconds. */
  readonly at: { readonly cron: string; readonly scheduledTime: number }
}

/** Outgoing requests one run may make. */
const mostOutgoing = 100
/** How long an old version may take to finish what it has in hand (decision 28). */
const drainMs = 30_000
/** `waitMs`: how long whoever caused an end waits for it. */
export const endPolicy = { waitMs: 5_000 }
/** Longer than `waitUntil` has once an answer is out. */
const forgetMs = 6 * 60_000

/** The requests of one login, or one tab of an agent's, at one address: those that read, or the others. */
type Visit = {
  /** Whether they are still wanted, and if so whether by the version that is there now. */
  readonly standing: () => 'keep' | 'drain' | Cut
  /** Aborted with a `Cut`. Nothing they ask of aina is answered afterwards. */
  readonly cut: AbortController
  /** False while a person has the agent's tab or paused it: then nothing goes to other services for them. */
  readonly mayAskOut: () => boolean
  /** Asked for by a page a person has now, in the agent's tab: what they type may be in any of it. */
  readonly byPerson: () => boolean
  /** What went to other services and has no answer yet. */
  readonly asking: Set<AbortController>
  /** Answers that are not all out. */
  open: number
  /** When one of them last did anything. */
  at: number
}
/** One process, which all logins of a person share. It is there at least as long as they are. */
type Process = {
  readonly key: UnitKey
  readonly projectId: ProjectId
  readonly visits: Map<string, Visit>
  /** What the runner was told last: to give it nothing new and let it finish, or to end it now. */
  told: 'drain' | 'end' | null
  /**
   * What a person typed in an agent's tab may be in its memory. The program is the agent's own and could show it
   * later, so the process ends when they give the tab back, and nothing is written down of what it did.
   */
  typed: boolean
  /** While it ends for that. */
  clearing: Promise<void> | null
  /** Writes down that runs of it were left out, if any were. */
  leftOut: (() => void) | null
}

export function createBackends(deps: {
  runner: BackendRunner
  connections: AppConnections
  apps: ServedApps
  invoke: () => Invoke
  action: (name: string) => ActionDef | null
  /** The bytes of a file, if this session may read them: what a page's `fileUrl` is answered from. */
  file: (session: Session, projectId: ProjectId, fileId: FileId, version: number | null) => ServedFile | null
  /** How often it is checked that what runs is still wanted. */
  sweepMs: number
}) {
  const { runner, apps } = deps
  const processes = new Map<string, Process>()
  /** Projects nothing may start in now, by how many ask for that. */
  const closed = new Map<ProjectId, number>()

  /** Where the runs of each app are written down. Gone with a restart, as the processes are. */
  const logs = new Map<NodeId, (run: RunRecord | LeftOut) => void>()
  runner.onRun((run) => {
    const write = logs.get(run.unit.app)
    const p = processes.get(keyOf(run.unit))
    if (!p?.clearing && !(p && mayHoldTyped(p))) return write?.(run)
    // Once, and only when it is over: how often and when there was one is the program's to choose.
    const { unit } = run
    p.leftOut ??= () => write?.({ unit, leftOut: true, startedAt: new Date().toISOString() })
  })
  const mayHoldTyped = (p: Process) => {
    p.typed ||= [...p.visits.values()].some((visit) => visit.byPerson())
    return p.typed
  }

  const keyOf = (k: UnitKey) => `${k.app} ${k.build} ${k.who} ${k.mode}`
  const failedToEnd = (e: unknown) => console.error('backend: could not end a process', e)

  /** Their requests are over for aina at once, whatever the program still does with them. */
  function cutOff(p: Process, why: (visit: Visit) => Cut | null): void {
    for (const [id, visit] of p.visits) {
      const cut = why(visit)
      if (!cut) continue
      p.visits.delete(id)
      visit.cut.abort(cut)
    }
  }

  /** Resolves when nothing of them runs any more. Rejects when that is not certain: the next sweep tries again. */
  async function stopped(which: readonly Process[]): Promise<void> {
    if (!which.length) return
    const ids = new Set(which.map((p) => keyOf(p.key)))
    const typed = which.filter((p) => p.typed)
    const ending = runner.end((unit) => ids.has(keyOf(unit)), 0)
    for (const p of which) p.told = 'end'
    for (const p of typed) {
      // What they type from now on is in the next one.
      p.typed = false
      p.clearing = ending
    }
    try {
      await ending
    } catch (e) {
      for (const p of typed) p.typed = true
      throw e
    } finally {
      for (const p of which) p.told = null
      for (const p of typed) {
        p.clearing = null
        p.leftOut?.()
        p.leftOut = null
      }
    }
    for (const p of which) if (!p.visits.size && processes.get(keyOf(p.key)) === p) processes.delete(keyOf(p.key))
  }

  /**
   * Breaks off the requests of whoever may not go on, and ends the processes nobody is left in or whose
   * version was replaced: the app is taken down, in the trash, in an archived or deleted project, or closed to
   * them, or their login ended. Resolves when what had to end at once has ended, or takes too long to: nobody's
   * work waits for that, since what it asks for is refused already.
   */
  async function settle(): Promise<void> {
    try {
      const left: Process[] = []
      const old = Date.now() - forgetMs
      for (const p of processes.values()) {
        for (const [id, visit] of p.visits) if (!visit.open && visit.at < old) p.visits.delete(id)
        let current = false
        cutOff(p, (visit) => {
          const standing = visit.standing()
          if (standing === 'keep') current = true
          return standing === 'keep' || standing === 'drain' ? null : standing
        })
        for (const visit of p.visits.values()) if (!visit.mayAskOut()) for (const out of visit.asking) out.abort()
        // Given back: what is under way was still asked for by the person.
        if (mayHoldTyped(p) && ![...p.visits.values()].some((visit) => visit.byPerson())) cutOff(p, () => 'held')
        if (p.told === 'end') continue
        if (!p.visits.size) left.push(p)
        else if (current) p.told = null
        else if (p.told === null) {
          p.told = 'drain'
          runner.end((unit) => keyOf(unit) === keyOf(p.key), drainMs).catch(failedToEnd)
        }
      }
      if (left.length) await Promise.race([stopped(left).catch(failedToEnd), Bun.sleep(endPolicy.waitMs)])
    } catch (e) {
      console.error('backend: could not end what should not run any more', e)
    }
  }
  /** Everything of a project ends at once: when it is rewound or deleted. Rejects when it is not certain to have. */
  async function stopProject(projectId: ProjectId): Promise<void> {
    const theirs = [...processes.values()].filter((p) => p.projectId === projectId)
    for (const p of theirs) cutOff(p, () => 'busy')
    await stopped(theirs)
  }
  const timer = setInterval(() => void settle(), deps.sweepMs)
  timer.unref()

  const failed = (code: string, message: string): EnvAnswer => ({ kind: 'failed', code, message })

  async function act(
    session: Session,
    app: ServedApp,
    call: Extract<EnvCall, { kind: 'action' }>,
    run: { reading: boolean; preview: boolean },
  ): Promise<EnvAnswer> {
    if (call.name === 'me') return { kind: 'value', value: { value: apps.me(session, app, run.preview) } }
    const def = deps.action(call.name)
    if (!def?.app) return failed('not_found', text.apps.http.notFound)
    const writes = mutates(def)
    if (writes && run.reading) return failed('not_allowed', t.readOnly)
    const fields =
      typeof call.input === 'object' && call.input !== null && !Array.isArray(call.input) ? call.input : null
    const input = fields && {
      ...fields,
      projectId: app.projectId,
      ...(writes && session.actor.kind !== 'human' && { reason: reasonOf(session.actor.kind) }),
    }
    const outcome = await deps.invoke()(def, session, input)
    if (!outcome.ok) {
      const { code, message } = outcome.error
      const places = outcome.error.code === 'invalid' && outcome.error.issues.map((i) => `${i.path}: ${i.message}`)
      return failed(code, places ? `${message}\n${places.join('\n')}` : message)
    }
    const { value, change } = outcome
    return { kind: 'value', value: { value, ...(change && { change }) } }
  }

  /** `env.readFile`. Whatever is wrong with what was asked for, the answer is the same. */
  function read(
    session: Session,
    projectId: ProjectId,
    call: Extract<EnvCall, { kind: 'file' }>,
    stop: AbortSignal,
  ): EnvAnswer {
    const id = FileIdSchema.safeParse(call.id)
    const file = id.success && !stop.aborted ? deps.file(session, projectId, id.data, call.version) : null
    if (!file) return failed('not_found', notFound.message)
    const headers: HeaderList = [
      ['content-type', file.mime],
      ['content-length', String(file.size)],
    ]
    // Closed as soon as it is read out, given up or cut: a stream of a Bun file holds it no longer than that.
    const body = untilCut(Bun.file(file.path).stream(), stop, () => undefined)
    return { kind: 'response', status: 200, headers, body }
  }

  const no = (why: Failed['why'], began = false, detail = '', places: string[] = []): Failed => ({
    ok: false,
    ...{ why, began, detail, places },
  })

  /**
   * In development, the server is whatever the terminal has now. Looked into only for who may open it: that
   * takes work. A page there was made of no version, so it goes by the program there is now.
   */
  async function current(whose: RunFor): Promise<RunFor | Failed> {
    const { caller, place } = whose
    if (place.at.kind !== 'dev') return whose
    // Theirs as it is, not narrowed to the app: an app's session cannot see what is being developed.
    let theirs = null as Session | null
    caller.enter((s) => {
      theirs = s
      return apps.at(s, place)
    })
    const dev = theirs && (await apps.prepareDev(theirs, place))
    if (!dev) return no('not_found')
    if (!dev.ok) return no(dev.why === 'off' ? 'unavailable' : 'build', false, dev.detail)
    return { ...whose, caller: { ...caller, build: dev.id } }
  }

  /**
   * Lets one run in, or says why not. `env` answers what its program asks for, as the person it is for and
   * only for as long as they may; `cut` is aborted with a `Cut` once they may not. `over` when its answer is out.
   */
  function admit({ caller, place, trial }: RunFor, reading: boolean) {
    const first = caller.enter((session) => apps.at(session, place))
    if (!first) return no('not_found')
    const { app, session } = first
    const { program } = app
    if (app.build.id !== caller.build) return no(program ? 'updated' : 'not_found')
    if (!program) return no('not_found')
    if (closed.has(app.projectId)) return no('busy')

    const { actor } = session
    const agent = actor.kind === 'agent'
    const automation = actor.kind === 'automation'
    const mode = place.at.kind === 'live' ? 'live' : place.at.kind === 'dev' ? 'dev' : 'preview'
    logs.set(app.nodeId, app.ran)
    // An automation has a process of its own, so that one that hangs takes nothing of its person's along.
    const who = agent ? `agent:${actor.agentId}` : automation ? caller.from : principalOf(actor)
    const key: UnitKey = { app: app.nodeId, build: caller.build, who, mode }
    // Not only writes here: its program could send something out. Asked again for every call it makes.
    const mayAskOut = () => trial === null || trial.mayWrite()
    const held = () => !reading && mode === 'live' && !mayAskOut()
    if (held()) return no('held')

    const id = keyOf(key)
    const byPerson = () => trial?.byPerson() === true
    const process = processes.get(id) ?? {
      ...{ key, projectId: app.projectId, visits: new Map() },
      ...{ told: null, typed: false, clearing: null, leftOut: null },
    }
    if (process.clearing) return { ok: false as const, again: process.clearing }
    if (process.typed && !byPerson()) return no('busy')
    processes.set(id, process)
    if (byPerson()) {
      process.typed = true
      // What the agent itself still waits for could answer with what is typed from here on.
      cutOff(process, (visit) => (visit.byPerson() ? null : 'held'))
    }
    const visitId = `${caller.from} ${pathOf(place)} ${reading}`
    const standing = () => {
      const now = caller.enter((s) => apps.at(s, place))
      if (!now) return 'not_found'
      if (held()) return 'held'
      return now.app.build.id === key.build ? 'keep' : 'drain'
    }
    const visit = process.visits.get(visitId) ?? {
      standing,
      mayAskOut,
      byPerson,
      cut: new AbortController(),
      asking: new Set(),
      open: 0,
      at: 0,
    }
    process.visits.set(visitId, visit)
    const cut = visit.cut.signal
    visit.open++
    visit.at = Date.now()
    let open = true
    const over = () => {
      if (!open) return
      open = false
      visit.open--
      visit.at = Date.now()
    }
    const broken = (): Stop | null => (!cut.aborted ? null : cut.reason === 'held' ? 'held' : 'ended')

    let outgoing = 0
    // The program asks over a connection of everybody's: said to it in the language of who this run is for.
    const env: Env = speaking(async (call, signal) => {
      // Asked again for every call: what was taken back meanwhile is gone.
      const now = caller.enter((s) => apps.during(s, place, caller.build), broken)
      if (!now || cut.aborted) return failed('not_found', notFound.message)
      if (call.kind === 'connect' && !mayAskOut()) return failed('held', t.heldOut)
      if (held()) return failed('not_allowed', text.apps.rules.held)
      visit.at = Date.now()
      if (call.kind === 'action') return act(now.session, now.app, call, { reading, preview: mode !== 'live' })
      // Aina's own data, like a read of a database: not counted with what goes out.
      if (call.kind === 'file') return read(now.session, app.projectId, call, AbortSignal.any([signal, cut]))
      outgoing++
      if (outgoing > mostOutgoing) return failed('not_allowed', t.tooManyOut(mostOutgoing))
      const method = call.method.toUpperCase()
      if (method !== 'GET' && method !== 'HEAD') {
        if (reading) return failed('not_allowed', t.readOnly)
        if (agent || mode !== 'live') return failed('not_allowed', t.agentReads)
      }
      const out = new AbortController()
      visit.asking.add(out)
      const answer = await deps.connections
        .send(
          {
            projectId: app.projectId,
            app: app.nodeId,
            title: now.app.title,
            // Nobody is there to use a key or a login of their own.
            person: automation ? null : principalOf(now.session.actor),
            declared: now.app.build.manifest.connect,
            // An agent trying the app out reads and no more, live version or not.
            mode: agent ? 'preview' : mode,
          },
          call,
          AbortSignal.any([signal, cut, out.signal]),
        )
        .finally(() => visit.asking.delete(out))
      if (!out.signal.aborted) return answer
      if (answer.kind === 'response') answer.body.cancel().catch(() => undefined)
      return failed('held', t.heldOut)
    })

    const unit: Unit = { ...key, share: principalOf(actor), source: () => program.source() }
    /** Why it came to nothing. */
    const failure = (e: unknown): Failed => {
      over()
      if (cut.aborted) return no(cut.reason, true)
      if (!(e instanceof RunFailure)) throw e
      // Numbers alone, each looked up in the program's own map: nothing else of what it said comes along.
      const at = e.detail.match(/\bserver\.js:\d{1,9}:\d{1,9}\b/g) ?? []
      const began = e.code !== 'busy' && e.code !== 'unavailable'
      return no(e.code, began, program.places(e.detail), [...new Set(at)].slice(0, 5).map(program.places))
    }
    return { ok: true as const, unit, env, cut, over, failure }
  }

  /** The same, once what a person typed is out of the way. */
  async function admitted(whose: RunFor, reading: boolean) {
    const run = admit(whose, reading)
    if (run.ok || !('again' in run)) return run
    await Promise.race([run.again.catch(() => undefined), Bun.sleep(endPolicy.waitMs)])
    const next = admit(whose, reading)
    return !next.ok && 'again' in next ? no('busy') : next
  }

  async function serve({ request, ...asked }: BackendAsk): Promise<Served> {
    const whose = await current(asked)
    if ('ok' in whose) return whose
    const run = await admitted(whose, request.method === 'GET' || request.method === 'HEAD')
    if (!run.ok) return run
    const { cut, over } = run
    try {
      const signal = AbortSignal.any([request.signal, cut])
      const answer = await runner.fetch(run.unit, { ...request, signal }, run.env)
      // At once when it was cut in the meantime.
      if (!cut.aborted) return { ok: true, answer: { ...answer, body: untilCut(answer.body, cut, over) } }
      answer.body.cancel().catch(() => undefined)
      return no(cut.reason, true)
    } catch (e) {
      return run.failure(e)
    }
  }

  /**
   * Runs the program's `scheduled()` once and resolves when it and its `waitUntil` are done. The live version
   * runs by itself for automations alone: anybody else tries a version out, where nothing can be changed.
   */
  async function scheduled({ at, ...asked }: ScheduledAsk): Promise<{ readonly ok: true } | Failed> {
    const whose = await current(asked)
    if ('ok' in whose) return whose
    const by = whose.caller.enter((session) => apps.at(session, whose.place))?.session.actor.kind
    if (whose.place.at.kind === 'live' && by !== 'automation') return no('not_found')
    const run = await admitted(whose, false)
    if (!run.ok) return run
    const { cut, over } = run
    const ended = Promise.withResolvers<never>()
    const end = () => ended.reject(cut.reason)
    cut.addEventListener('abort', end, { once: true })
    try {
      // The process may take a while to end after nothing it asks for is answered any more.
      await Promise.race([runner.scheduled(run.unit, at, run.env), ended.promise])
      over()
      return { ok: true }
    } catch (e) {
      return run.failure(e)
    } finally {
      cut.removeEventListener('abort', end)
    }
  }

  return {
    serve,
    scheduled,
    problem: () => runner.problem(),
    async tryOut(code: string, source: Uint8Array) {
      try {
        return await runner.tryOut(code, source)
      } catch (e) {
        if (!(e instanceof RunFailure)) throw e
        return { ok: false as const, detail: e.detail, again: true }
      }
    },
    settle,
    stopProject,
    /**
     * Does `work` while nothing of the project runs, and nothing starts. What a process has in memory is from
     * before: when it is not certain soon that every one has ended, this rejects and `work` is not done.
     */
    async whileStopped<T>(projectId: ProjectId, work: () => T): Promise<T> {
      closed.set(projectId, (closed.get(projectId) ?? 0) + 1)
      try {
        const ended = stopProject(projectId).then(
          () => true,
          (e: unknown) => {
            failedToEnd(e)
            return false
          },
        )
        if (!(await Promise.race([ended, Bun.sleep(endPolicy.waitMs)]))) fail.notAllowed(t.notStopped)
        return work()
      } finally {
        const others = (closed.get(projectId) ?? 1) - 1
        if (others) closed.set(projectId, others)
        else closed.delete(projectId)
      }
    },
    async stop(): Promise<void> {
      clearInterval(timer)
      for (const p of processes.values()) cutOff(p, () => 'busy')
      processes.clear()
      await runner.stop()
    },
    close(): void {
      clearInterval(timer)
    },
  }
}
export type Backends = ReturnType<typeof createBackends>
