/**
 * Crash points for the forced-termination tests. When AINA_FAILPOINT names a point, reaching it kills
 * the process with SIGKILL: no finally blocks, no SQLite cleanup, exactly like a power cut.
 * Unset in production, so each call is one environment lookup.
 */
export const failpoints = [
  'commit.before_commit',
  'commit.after_commit',
  'drain.after_log_insert',
  'swap.before_rename',
  'swap.after_rename',
] as const
export type Failpoint = (typeof failpoints)[number]

export function failpoint(name: Failpoint): void {
  if (process.env.AINA_FAILPOINT === name) process.kill(process.pid, 'SIGKILL')
}
