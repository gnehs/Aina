/**
 * Crash points for the forced-termination tests. When AINA_FAILPOINT names a point, reaching it kills
 * the process with SIGKILL: no finally blocks, no SQLite cleanup. This is a process crash, not a power
 * cut: the operating system keeps every write already handed to it, so these tests cannot show what a
 * missing fsync would lose. Durability across power loss rests on `synchronous = FULL` in
 * store/sqlite.ts instead. Unset in production, so each call is one environment lookup.
 */
export const failpoints = [
  'commit.before_commit',
  'commit.after_commit',
  'drain.after_log_insert',
  'swap.before_rename',
  'swap.after_rename',
  'snapshot.before_points_commit',
  'snapshot.after_points_commit',
  'collect.before_commit',
  'prune.row_gone',
  'blob.before_rename',
  'blob.after_rename',
  'delete.before_commit',
  'delete.after_commit',
  'delete.first_file_gone',
  'delete.first_place_gone',
  'schedule.before_commit',
  'run.begun',
  'run.answered',
  'hook.stored',
  'starter.between',
  'publish.after_point',
] as const
export type Failpoint = (typeof failpoints)[number]

export function failpoint(name: Failpoint): void {
  if (process.env.AINA_FAILPOINT === name) process.kill(process.pid, 'SIGKILL')
}
