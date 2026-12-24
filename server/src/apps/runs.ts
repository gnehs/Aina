/** Each run of an app's server, kept in the project's log.db for `apps.logs` (docs/decisions/28). */
import type { NodeId } from '../core/ids'
import type { ProjectStore } from '../store/project-store'

export const runLimits = { each: 1_000, days: 7 } as const

export type KeptRun = {
  readonly id: number
  readonly mode: 'live' | 'preview' | 'dev'
  readonly build: string
  readonly who: string
  readonly what: string
  readonly at: string
  readonly ms: number
  readonly status: number | null
  readonly failure: string | null
  readonly detail: string | null
  readonly places: string | null
  readonly finished: number
  readonly cpu_ms: number | null
  readonly memory_mb: number | null
  readonly output: string
}

type RunOf = { readonly mode: 'live' | 'preview' | 'dev'; readonly build: string; readonly who: string }
/** Runs while a person had the agent's tab, of which only that there were some is kept (actions/backends.ts). */
export type LeftOut = { readonly unit: RunOf; readonly leftOut: true; readonly startedAt: string }
/** What the runner says of a run (backend/contract.ts `RunRecord`), as far as it is kept. */
export type AppRun = {
  readonly unit: RunOf
  readonly what:
    | { readonly kind: 'fetch'; readonly method: string; readonly path: string }
    | { readonly kind: 'scheduled' }
  readonly startedAt: string
  readonly ms: number
  readonly status: number | null
  readonly failure: { readonly code: string; readonly detail: string } | null
  readonly finished: boolean
  readonly cpuMs: number | null
  readonly memoryMb: number | null
  readonly output: string
}

export function addRun(
  store: ProjectStore,
  node: NodeId,
  r: Omit<AppRun, 'what'> & { readonly what: AppRun['what'] | null },
  detail: string,
  places: string,
  now: Date,
) {
  const what = !r.what ? '' : r.what.kind === 'fetch' ? `${r.what.method} ${r.what.path.slice(0, 500)}` : 'scheduled'
  const oldest = new Date(now.getTime() - runLimits.days * 86_400_000).toISOString()
  store.log.tx(() => {
    store.log.run(
      `INSERT INTO app_runs
         (node_id, mode, build, who, what, at, ms, status, failure, detail, places, finished, cpu_ms, memory_mb, output)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ...[node, r.unit.mode, r.unit.build, r.unit.who, what, r.startedAt, r.ms, r.status],
        ...[r.failure?.code ?? null, detail || null, places || null, r.finished ? 1 : 0],
        ...[r.cpuMs, r.memoryMb, r.output],
      ],
    )
    store.log.run(
      `DELETE FROM app_runs WHERE node_id = ? AND (at < ? OR id <=
         (SELECT id FROM app_runs WHERE node_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?))`,
      [node, oldest, node, runLimits.each],
    )
  })
}

/** What stands for them among the runs: the one kind that asked for nothing. */
export const addLeftOut = (store: ProjectStore, node: NodeId, { unit, startedAt }: LeftOut, now: Date) =>
  addRun(
    store,
    node,
    {
      ...{ unit, startedAt, what: null, ms: 0, status: null, failure: null },
      ...{ finished: true, cpuMs: null, memoryMb: null, output: '' },
    },
    '',
    '',
    now,
  )
export const isLeftOut = (r: KeptRun) => r.what === ''

/** Newest first. `agent`: one sees every run of the live version, and of the others only its own. */
export function listRuns(
  store: ProjectStore,
  node: NodeId,
  ask: { agent: string | null; failedOnly: boolean; runId: number | null; limit: number; since: string },
): KeptRun[] {
  return store.log.all<KeptRun>(
    `SELECT * FROM app_runs WHERE node_id = ? AND at >= ?
       AND (? IS NULL OR mode = 'live' OR who = ?)
       AND (? = 0 OR failure IS NOT NULL)
       AND (? IS NULL OR id = ?)
     ORDER BY id DESC LIMIT ?`,
    [node, ask.since, ask.agent, ask.agent, ask.failedOnly ? 1 : 0, ask.runId, ask.runId, ask.limit],
  )
}
