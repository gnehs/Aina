import type { By, PausedBy, RunProblem, RunSource, RunState, TriggerAction, TriggerSource } from '../core/automation'
import type { NodeId, ProjectId, RunId, TriggerId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db, Param } from './sqlite'

/** What goes with a project (belongings.ts). `hook_events` goes along with `triggers`. */
export const automationRows: readonly ProjectRows[] = [
  { table: 'runs', where: 'project_id = ?' },
  { table: 'triggers', where: 'project_id = ?' },
  { table: 'automation_sites', where: 'project_id = ?' },
  { table: 'automation_pauses', where: 'project_id = ?' },
]

export type Hook = {
  /** sha256 of the secret in the address: what arrives is compared with it. */
  readonly hash: string
  /** The same secret sealed, to show the address again. */
  readonly sealed: string
  /** Set: every request must carry a signature made with this key. */
  readonly signing: { readonly header: string; readonly sealed: string } | null
}
export type Trigger = {
  readonly id: TriggerId
  readonly projectId: ProjectId
  readonly name: string
  readonly on:
    | { readonly source: 'cron'; readonly cron: string; readonly timezone: string }
    | { readonly source: 'webhook'; readonly hook: Hook }
  readonly action: TriggerAction
  readonly paused: PausedBy | null
  /** The next time of a schedule. null while paused, and for webhooks. */
  readonly nextAt: string | null
  readonly principal: UserId
  readonly savedBy: By
  readonly createdAt: string
  readonly updatedAt: string
}
export type Run = {
  readonly id: RunId
  readonly triggerId: TriggerId
  readonly projectId: ProjectId
  readonly source: RunSource
  /** Who ran it by hand, or who had set up what ran by itself. null: skipped, or from before that was kept. */
  readonly by: By | null
  /** Every app it was for, or did something in: what it holds may be that app's. */
  readonly apps: readonly NodeId[]
  readonly scheduledFor: string | null
  readonly late: boolean
  readonly eventId: string | null
  readonly contentType: string | null
  readonly hasContent: boolean
  readonly state: RunState
  readonly attempts: number
  readonly nextAt: string | null
  readonly times: number
  readonly problem: RunProblem | null
  readonly status: number | null
  readonly response: string | null
  readonly createdAt: string
  readonly endedAt: string | null
}
export type NewRun = Pick<
  Run,
  'id' | 'triggerId' | 'projectId' | 'source' | 'by' | 'apps' | 'scheduledFor' | 'late' | 'eventId'
> & {
  readonly content: Uint8Array | null
  readonly contentType: string | null
  readonly at: string
}

export type Failure = {
  readonly triggerId: TriggerId
  readonly count: number
  readonly lastAt: string
  readonly problem: RunProblem | null
}

type TriggerRow = {
  id: TriggerId
  project_id: ProjectId
  name: string
  source: TriggerSource
  cron: string | null
  timezone: string | null
  action: string
  hook_hash: string | null
  hook_sealed: string | null
  sign_header: string | null
  sign_sealed: string | null
  paused: PausedBy | null
  next_at: string | null
  principal: UserId
  saved_by: string
  created_at: string
  updated_at: string
}
type RunRow = {
  id: RunId
  trigger_id: TriggerId
  project_id: ProjectId
  source: RunSource
  by: string | null
  scheduled_for: string | null
  late: number
  event_id: string | null
  content_type: string | null
  has_content: number
  state: RunState
  attempts: number
  next_at: string | null
  times: number
  problem: RunProblem | null
  status: number | null
  response: string | null
  created_at: string
  ended_at: string | null
}

/** The schema's CHECKs promise that these go together with `source`. */
const toTrigger = (r: TriggerRow): Trigger => ({
  id: r.id,
  projectId: r.project_id,
  name: r.name,
  on:
    r.source === 'cron'
      ? { source: 'cron', cron: r.cron ?? '', timezone: r.timezone ?? '' }
      : {
          source: 'webhook',
          hook: {
            hash: r.hook_hash ?? '',
            sealed: r.hook_sealed ?? '',
            signing: r.sign_header && r.sign_sealed ? { header: r.sign_header, sealed: r.sign_sealed } : null,
          },
        },
  action: JSON.parse(r.action) as TriggerAction,
  paused: r.paused,
  nextAt: r.next_at,
  principal: r.principal,
  savedBy: JSON.parse(r.saved_by) as By,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})
/** What the column `by` holds: whom, with the apps beside it. Neither is there for what a stored run never had. */
type Told = Partial<By> & { readonly apps?: readonly NodeId[] }
const told = (by: By | null, apps: readonly NodeId[]) =>
  by || apps.length ? JSON.stringify({ ...by, ...(apps.length && { apps }) }) : null
function readTold(stored: string | null): Pick<Run, 'by' | 'apps'> {
  const { apps = [], ...by } = JSON.parse(stored ?? '{}') as Told
  return { apps, by: by.kind ? (by as By) : null }
}
const toRun = (r: RunRow): Run => ({
  id: r.id,
  triggerId: r.trigger_id,
  projectId: r.project_id,
  source: r.source,
  ...readTold(r.by),
  scheduledFor: r.scheduled_for,
  late: r.late === 1,
  eventId: r.event_id,
  contentType: r.content_type,
  hasContent: r.has_content === 1,
  state: r.state,
  attempts: r.attempts,
  nextAt: r.next_at,
  times: r.times,
  problem: r.problem,
  status: r.status,
  response: r.response,
  createdAt: r.created_at,
  endedAt: r.ended_at,
})

const runCols = `id, trigger_id, project_id, source, by, scheduled_for, late, event_id, content_type,
  content IS NOT NULL AS has_content, state, attempts, next_at, times, problem, status, response, created_at, ended_at`

/** The part of aina.db for schedules, webhooks and what they did. Every rule about them is in actions/automation.ts. */
export function createAutomationTables(db: Db) {
  const all = (where: string, params: readonly Param[]) =>
    db.all<TriggerRow>(`SELECT * FROM triggers WHERE ${where} ORDER BY id`, params).map(toTrigger)
  const runs = (where: string, params: readonly Param[], tail = '') =>
    db.all<RunRow>(`SELECT ${runCols} FROM runs WHERE ${where} ${tail}`, params).map(toRun)
  return {
    trigger: (id: TriggerId): Trigger | null => all('id = ?', [id])[0] ?? null,
    triggersOf: (project: ProjectId): Trigger[] => all('project_id = ?', [project]),
    due: (now: string): Trigger[] => all('next_at <= ?', [now]),
    saveTrigger(t: Trigger): void {
      const { on } = t
      const [cron, zone] = on.source === 'cron' ? [on.cron, on.timezone] : [null, null]
      const hook = on.source === 'webhook' ? on.hook : null
      db.run(
        `INSERT INTO triggers (id, project_id, name, source, cron, timezone, action, hook_hash, hook_sealed,
           sign_header, sign_sealed, paused, next_at, principal, saved_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, source = excluded.source, cron = excluded.cron,
           timezone = excluded.timezone, action = excluded.action, hook_hash = excluded.hook_hash,
           hook_sealed = excluded.hook_sealed, sign_header = excluded.sign_header, sign_sealed = excluded.sign_sealed,
           paused = excluded.paused, next_at = excluded.next_at, principal = excluded.principal,
           saved_by = excluded.saved_by, updated_at = excluded.updated_at`,
        [
          ...[t.id, t.projectId, t.name, on.source, cron, zone, JSON.stringify(t.action)],
          ...[hook?.hash ?? null, hook?.sealed ?? null],
          ...[hook?.signing?.header ?? null, hook?.signing?.sealed ?? null],
          ...[t.paused, t.nextAt, t.principal, JSON.stringify(t.savedBy), t.createdAt, t.updatedAt],
        ],
      )
    },
    /** What it says of a failure, or null: it worked since, or a person changed it. */
    failing: (id: TriggerId): 'untold' | 'told' | null =>
      db.get<{ failing: 'untold' | 'told' | null }>('SELECT failing FROM triggers WHERE id = ?', [id])?.failing ?? null,
    markFailing: (id: TriggerId): void => {
      db.run("UPDATE triggers SET failing = 'untold' WHERE id = ? AND failing IS NULL", [id])
    },
    failingTold: (id: TriggerId): void => {
      db.run("UPDATE triggers SET failing = 'told' WHERE id = ? AND failing = 'untold'", [id])
    },
    clearFailing: (id: TriggerId): void => {
      db.run('UPDATE triggers SET failing = NULL WHERE id = ?', [id])
    },
    deleteTrigger: (id: TriggerId): boolean => db.run('DELETE FROM triggers WHERE id = ?', [id]).changes === 1,
    setNext: (id: TriggerId, nextAt: string | null) =>
      db.run('UPDATE triggers SET next_at = ? WHERE id = ?', [nextAt, id]),

    projectPaused: (project: ProjectId): boolean =>
      db.get('SELECT 1 AS x FROM automation_pauses WHERE project_id = ?', [project]) !== null,
    /** Whether anything changed. */
    setProjectPaused: (project: ProjectId, paused: boolean, by: UserId, at: string): boolean =>
      (paused
        ? db.run('INSERT INTO automation_pauses (project_id, by, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [
            project,
            by,
            at,
          ])
        : db.run('DELETE FROM automation_pauses WHERE project_id = ?', [project])
      ).changes === 1,

    sites: (project: ProjectId): string[] =>
      db
        .all<{ site: string }>('SELECT site FROM automation_sites WHERE project_id = ? ORDER BY site', [project])
        .map((r) => r.site),
    setSite: (project: ProjectId, site: string, allowed: boolean, by: UserId, at: string): boolean =>
      (allowed
        ? db.run(
            'INSERT INTO automation_sites (project_id, site, added_by, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
            [project, site, by, at],
          )
        : db.run('DELETE FROM automation_sites WHERE project_id = ? AND site = ?', [project, site])
      ).changes === 1,

    addRun(r: NewRun): void {
      db.run(
        `INSERT INTO runs (id, trigger_id, project_id, source, by, scheduled_for, late, event_id, content, content_type,
           state, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`,
        [
          ...[r.id, r.triggerId, r.projectId, r.source, told(r.by, r.apps), r.scheduledFor],
          ...[r.late ? 1 : 0, r.eventId, r.content, r.contentType, r.at, r.at],
        ],
      )
    },
    /** A run that never was. One right after another for the same reason is counted in the first's row. */
    addSkipped(
      r: Pick<Run, 'id' | 'triggerId' | 'projectId' | 'apps' | 'scheduledFor'>,
      problem: RunProblem,
      at: string,
    ): void {
      const last = runs('trigger_id = ?', [r.triggerId], 'ORDER BY id DESC LIMIT 1')[0]
      if (last?.state === 'skipped' && last.problem === problem && `${last.apps}` === `${r.apps}`) {
        db.run('UPDATE runs SET times = times + 1, scheduled_for = ?, ended_at = ? WHERE id = ?', [
          r.scheduledFor,
          at,
          last.id,
        ])
        return
      }
      db.run(
        `INSERT INTO runs (id, trigger_id, project_id, source, by, scheduled_for, state, problem, created_at, ended_at)
         VALUES (?, ?, ?, 'cron', ?, ?, 'skipped', ?, ?, ?)`,
        [r.id, r.triggerId, r.projectId, told(null, r.apps), r.scheduledFor, problem, at, at],
      )
    },
    setApps: (r: Run, apps: readonly NodeId[]) =>
      db.run('UPDATE runs SET by = ? WHERE id = ?', [told(r.by, apps), r.id]),
    run: (id: RunId): Run | null => runs('id = ?', [id])[0] ?? null,
    content: (id: RunId): Uint8Array | null =>
      db.get<{ content: Uint8Array | null }>('SELECT content FROM runs WHERE id = ?', [id])?.content ?? null,
    /** Newest first. */
    runsOf: (trigger: TriggerId, limit: number, before: RunId | null): Run[] =>
      before === null
        ? runs('trigger_id = ?', [trigger, limit], 'ORDER BY id DESC LIMIT ?')
        : runs('trigger_id = ? AND id < ?', [trigger, before, limit], 'ORDER BY id DESC LIMIT ?'),
    openRuns: (trigger: TriggerId): number =>
      db.get<{ n: number }>('SELECT count(*) AS n FROM runs WHERE trigger_id = ? AND ended_at IS NULL', [trigger])?.n ??
      0,
    /** Oldest first. */
    ready: (now: string): { id: RunId; projectId: ProjectId; kind: TriggerAction['kind'] }[] =>
      db.all(
        `SELECT r.id, r.project_id AS projectId, t.action ->> '$.kind' AS kind FROM runs r
         JOIN triggers t ON t.id = r.trigger_id
         WHERE r.ended_at IS NULL AND r.next_at <= ? ORDER BY r.next_at, r.id`,
        [now],
      ),
    sending: (): Run[] => runs("state = 'sending'", []),
    /** false when it is not waiting any more. */
    begin: (id: RunId): boolean =>
      db.run(
        "UPDATE runs SET state = 'sending', next_at = NULL, attempts = attempts + 1 WHERE id = ? AND state = 'waiting'",
        [id],
      ).changes === 1,
    again: (id: RunId, nextAt: string, r: { problem: RunProblem; status: number | null; response: string | null }) =>
      db.run(
        `UPDATE runs SET state = 'waiting', next_at = ?, problem = ?, status = ?, response = ?
         WHERE id = ? AND state = 'sending'`,
        [nextAt, r.problem, r.status, r.response, id],
      ),
    end(
      id: RunId,
      r: { state: RunState; problem: RunProblem | null; status: number | null; response: string | null; at: string },
    ): void {
      db.run(
        `UPDATE runs SET state = ?, next_at = NULL, problem = ?, status = ?, response = ?, ended_at = ?
         WHERE id = ? AND ended_at IS NULL`,
        [r.state, r.problem, r.status, r.response, r.at, id],
      )
    },
    /** Everything still waiting, of one trigger or of a whole project. */
    cancelWaiting(of: { trigger: TriggerId } | { project: ProjectId }, at: string): void {
      const [column, id] = 'trigger' in of ? ['trigger_id', of.trigger] : ['project_id', of.project]
      db.run(
        `UPDATE runs SET state = 'cancelled', problem = 'stopped', next_at = NULL, ended_at = ?
         WHERE ${column} = ? AND state = 'waiting'`,
        [at, id],
      )
    },

    /** false when this event came before. */
    addEvent: (trigger: TriggerId, event: string, at: string): boolean =>
      db.run('INSERT INTO hook_events (trigger_id, event_id, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [
        trigger,
        event,
        at,
      ]).changes === 1,
    hasEvent: (trigger: TriggerId, event: string): boolean =>
      db.get('SELECT 1 AS x FROM hook_events WHERE trigger_id = ? AND event_id = ?', [trigger, event]) !== null,

    /**
     * Of each trigger of a project that has failed since it last worked: how often, and the latest of those
     * times. A run that only says it was stopped by someone is not a failure of it.
     */
    failures: (project: ProjectId): Failure[] =>
      db.all(
        // With one max() SQLite takes the other columns from the row that has it.
        `SELECT t.id AS triggerId, count(*) AS count, max(r.ended_at) AS lastAt, r.problem AS problem
         FROM triggers t JOIN runs r ON r.trigger_id = t.id
         WHERE t.project_id = ? AND r.state = 'failed'
           AND coalesce(r.problem, '') NOT IN ('paused', 'project_paused', 'person_gone')
           AND r.ended_at > coalesce(
             (SELECT max(ended_at) FROM runs WHERE trigger_id = t.id AND state = 'done'), '')
         GROUP BY t.id`,
        [project],
      ),
    /** Keeps the newest `runs` of a trigger. What has not ended stays. */
    pruneRuns(trigger: TriggerId, kept: number): void {
      db.run(
        `DELETE FROM runs WHERE trigger_id = ? AND ended_at IS NOT NULL AND id <=
           (SELECT id FROM runs WHERE trigger_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)`,
        [trigger, trigger, kept],
      )
    },
    pruneOld(runsBefore: string, eventsBefore: string): void {
      db.run('DELETE FROM runs WHERE ended_at < ?', [runsBefore])
      db.run('DELETE FROM hook_events WHERE at < ?', [eventsBefore])
    },
    /** Lets go of what the oldest runs received until the project holds no more than `bytes`. */
    pruneContent(project: ProjectId, bytes: number): void {
      db.run(
        `UPDATE runs SET content = NULL WHERE ended_at IS NOT NULL AND id IN (
           SELECT id FROM (SELECT id, sum(length(content)) OVER (ORDER BY id DESC) AS total
             FROM runs WHERE project_id = ? AND content IS NOT NULL) WHERE total > ?)`,
        [project, bytes],
      )
    },
  }
}
