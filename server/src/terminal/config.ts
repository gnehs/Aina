/** Settings of the terminal part, from the environment only: nothing a person or an agent can reach sets them. */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from '../core/text'
import { type Env, list, networkFrom, positive } from '../programs/config'
import type { HostConfig } from './host'
import type { Limits } from './protocol'

export const limitsFrom = (env: Env): Limits => {
  const maxMinutes = positive(env.AINA_TERMINAL_MAX_MINUTES, 60)
  return {
    commands: positive(env.AINA_TERMINAL_COMMANDS, 4),
    processes: positive(env.AINA_TERMINAL_PROCESSES, 200),
    memoryMb: positive(env.AINA_TERMINAL_MEMORY_MB, 2048),
    diskMb: positive(env.AINA_TERMINAL_DISK_MB, 10_240),
    idleMinutes: positive(env.AINA_TERMINAL_IDLE_MINUTES, 30),
    defaultMinutes: Math.min(maxMinutes, positive(env.AINA_TERMINAL_MINUTES, 10)),
    maxMinutes,
  }
}

export function hostConfig(
  env: Env,
  opts: { readonly workspaces: string; readonly socket: string; readonly self: readonly string[] },
): HostConfig {
  return {
    ...opts,
    runtime:
      env.AINA_TERMINAL_RUNTIME ||
      join(process.platform === 'linux' ? '/run' : tmpdir(), `aina-terminal-${process.pid}`),
    limits: limitsFrom(env),
    outputBytes: 1024 * 1024,
    kept: 50,
    fileJobMs: 30_000,
    minFreeMb: positive(env.AINA_TERMINAL_MIN_FREE_MB, 1024),
    ...networkFrom(env),
    allowPrivate: list(env.AINA_TERMINAL_ALLOW_PRIVATE),
    explain: (host, why) => text.terminal.refused[why](host),
  }
}
