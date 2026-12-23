/**
 * aina's side of the servers of apps (docs/decisions/28): a request is let in here and handed to whatever
 * runs programs (backend/contract.ts), and everything that program then asks for is decided here, from
 * the start, as the person whose request it is. The runner only keeps programs apart.
 */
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
  type Unit,
  type UnitKey,
} from '../backend/contract'
import { principalOf, type Session } from '../core/actor'
import type { AppPlace } from '../core/app-places'
import type { ServerCaller } from '../core/apps'
import { notFound } from '../core/errors'
import type { NodeId, ProjectId, UserId } from '../core/ids'
import { text } from '../core/text'
import type { ActionDef } from './define'
import { mutates } from './define'
import type { Invoke } from './invoke'

const t = text.apps.backend

/** For adapters/, which reach the runner only through here. */
export type { BackendAnswer, HeaderList }

/** Where no program runs them: without the terminal service there is nothing to keep them apart. */
export const absentRunner: BackendRunner = {
  problem: async () => t.noTerminal,
  tryOut: () => Promise.reject(new RunFailure('unavailable')),
  fetch: () => Promise.reject(new RunFailure('unavailable')),
  scheduled: () => Promise.reject(new RunFailure('unavailable')),
  end: async () => undefined,
  onRun: () => undefined,
  stop: async () => undefined,
}

/** Whom an outgoing request is for. The connections and their keys are actions/app-connections.ts's. */
export type ConnectCaller = {
  readonly projectId: ProjectId
  readonly app: NodeId
  /** Whose process this is. null: a schedule, a webhook or a visitor, who only get the project's keys. */
  readonly person: UserId | null
  /** `connect` of the aina.json of the version that is running, not of the newest commit. */
  readonly declared: Readonly<Record<string, unknown>>
  /** Anything but `live` may only GET and HEAD. */
  readonly mode: UnitKey['mode']
}
export type AppConnections = {
  send(caller: ConnectCaller, call: Extract<EnvCall, { kind: 'connect' }>, signal: AbortSignal): Promise<EnvAnswer>
}
export const noConnections: AppConnections = {
  send: async () => ({ kind: 'failed', code: 'not_connected', message: t.notConnected }),
}

type ServedApps = Pick<Apps['web'], 'at' | 'during' | 'me'>
type ServedApp = NonNullable<ReturnType<ServedApps['at']>>

export type Served =
  | { readonly ok: true; readonly answer: BackendAnswer }
  | {
      readonly ok: false
      /** `held`: a person took over the agent's tab; nothing it sends may change anything meanwhile. */
      readonly why: RunFailureCode | 'not_found' | 'updated' | 'held'
      /** What the program said, with places in its source. Only for those who may develop the app. */
      readonly detail: string
    }

export type BackendAsk = {
  readonly caller: ServerCaller
  readonly place: AppPlace
  /** The tab of an agent's browser the request came from. */
  readonly trial: { readonly mayWrite: boolean } | null
  readonly request: BackendRequest
}

/** Outgoing requests one run may make. */
const mostOutgoing = 100
/** How long an old version may take to finish what it has in hand (decision 28). */
const drainMs = 30_000
/** Longer than any run lasts: a request of 5 minutes and what comes after it. */
const forgetMs = 6 * 60_000

type Running = {
  readonly key: UnitKey
  readonly projectId: ProjectId
  /** Whether what it runs is still wanted, asked as the one who ran it last. */
  readonly standing: () => 'keep' | 'drain' | 'stop'
  readonly at: number
}

export function createBackends(deps: {
  runner: BackendRunner
  connections: AppConnections
  apps: ServedApps
  invoke: () => Invoke
  action: (name: string) => ActionDef | null
  /** How often it is checked that what runs is still wanted. */
  sweepMs: number
}) {
  const { runner, apps } = deps
  const running = new Map<string, Running>()

  const keyOf = (k: UnitKey) => `${k.app} ${k.code} ${k.who} ${k.mode}`
  function end(which: (entry: Running) => 'drain' | 'stop' | null): void {
    for (const [id, entry] of running) {
      const verdict = which(entry)
      if (!verdict) continue
      running.delete(id)
      runner
        .end((unit) => keyOf(unit) === id, verdict === 'drain' ? drainMs : 0)
        .catch((e) => console.error('backend: could not end a process', e))
    }
  }

  /**
   * Ends the processes nobody should have any more: the app is taken down, replaced, in the trash, in an
   * archived or deleted project, or closed to the one it runs for. What it asks for is refused in any case.
   */
  function settle(projectId?: ProjectId): void {
    end((entry) => {
      if (projectId && entry.projectId !== projectId) return null
      if (Date.now() - entry.at > forgetMs) {
        running.delete(keyOf(entry.key))
        return null
      }
      const standing = entry.standing()
      return standing === 'keep' ? null : standing
    })
  }
  const timer = setInterval(() => {
    try {
      settle()
    } catch (e) {
      console.error('backend: could not look after what runs', e)
    }
  }, deps.sweepMs)
  timer.unref()

  const failed = (code: string, message: string): EnvAnswer => ({ kind: 'failed', code, message })

  async function act(
    session: Session,
    app: ServedApp,
    call: Extract<EnvCall, { kind: 'action' }>,
    run: { reading: boolean; held: boolean; preview: boolean },
  ): Promise<EnvAnswer> {
    if (call.name === 'me') return { kind: 'value', value: { value: apps.me(session, app, run.preview) } }
    const def = deps.action(call.name)
    if (!def?.app) return failed('not_found', text.apps.http.notFound)
    const writes = mutates(def)
    if (writes && run.reading) return failed('not_allowed', t.readOnly)
    if (writes && run.held) return failed('not_allowed', text.apps.rules.held)
    const fields =
      typeof call.input === 'object' && call.input !== null && !Array.isArray(call.input) ? call.input : null
    const input = fields && {
      ...fields,
      projectId: app.projectId,
      ...(writes && session.actor.kind === 'agent' && { reason: text.apps.trying(app.title) }),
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

  async function serve({ caller, place, trial, request }: BackendAsk): Promise<Served> {
    const no = (why: Exclude<Served, { ok: true }>['why'], detail = ''): Served => ({ ok: false, why, detail })
    const first = caller.enter((session) => apps.at(session, place))
    if (!first) return no('not_found')
    const { app, session } = first
    const { program } = app
    if (app.build.id !== caller.build) return no(program ? 'updated' : 'not_found')
    if (!program) return no('not_found')

    const { actor } = session
    const agent = actor.kind === 'agent'
    const mode = place.at.kind === 'live' ? 'live' : 'preview'
    const who = agent ? `agent:${actor.agentId}` : principalOf(actor)
    const key: UnitKey = { app: app.nodeId, code: program.code, who, mode }
    const reading = request.method === 'GET' || request.method === 'HEAD'
    const held = trial !== null && !trial.mayWrite && mode === 'live'
    // Its program could send something out without writing anything here.
    if (held && !reading) return no('held')

    const id = keyOf(key)
    const standing = () => {
      const now = caller.enter((s) => apps.at(s, place))
      if (!now) return 'stop'
      return now.app.program?.code === key.code ? 'keep' : 'drain'
    }
    const mark = () => running.set(id, { key, projectId: app.projectId, standing, at: Date.now() })
    mark()

    let outgoing = 0
    const env: Env = async (call, signal) => {
      // Asked again for every call: what was taken back meanwhile is gone.
      const now = caller.enter((s) => apps.during(s, place, caller.build))
      if (!now) return failed('not_found', notFound.message)
      mark()
      if (call.kind === 'action') return act(now.session, now.app, call, { reading, held, preview: mode !== 'live' })
      outgoing++
      if (outgoing > mostOutgoing) return failed('not_allowed', t.tooManyOut(mostOutgoing))
      const method = call.method.toUpperCase()
      if (method !== 'GET' && method !== 'HEAD') {
        if (reading) return failed('not_allowed', t.readOnly)
        if (agent || mode !== 'live') return failed('not_allowed', t.agentReads)
      }
      const who = {
        projectId: app.projectId,
        app: app.nodeId,
        person: principalOf(now.session.actor),
        declared: {},
        // An agent trying the app out reads and no more, live version or not.
        mode: agent ? 'preview' : mode,
      } as const
      return deps.connections.send(who, call, signal)
    }

    const unit: Unit = { ...key, source: () => program.source() }
    try {
      return { ok: true, answer: await runner.fetch(unit, request, env) }
    } catch (e) {
      if (!(e instanceof RunFailure)) throw e
      return no(e.code, program.places(e.detail))
    }
  }

  return {
    serve,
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
    /** Everything of a project ends at once: before it is rewound or archived, and when it is deleted. */
    stopProject(projectId: ProjectId): void {
      end((entry) => (entry.projectId === projectId ? 'stop' : null))
    },
    async stop(): Promise<void> {
      clearInterval(timer)
      running.clear()
      await runner.stop()
    },
    close(): void {
      clearInterval(timer)
    },
  }
}
export type Backends = ReturnType<typeof createBackends>
