/** Settings of the terminal part. How it was started decides some; the settings pages decide the rest. */
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { terminalWords } from '../core/text-programs'
import { type Env, list, type Network, programSettings, type Told } from '../programs/config'
import type { HostConfig } from './host'
import type { Limits } from './protocol'

/** What an admin may change while the program runs. */
export type Live = {
  readonly limits: Limits
  readonly minFreeMb: number
  readonly timeZone: string | null
  readonly network: Network
}

/** The packages every project finds. In the image they stand elsewhere, and AINA_TERMINAL_KIT says where. */
function kitFrom(env: Env): string | null {
  const kit = env.AINA_TERMINAL_KIT || join(import.meta.dir, '..', '..', '..', 'app-kit', 'node_modules')
  return existsSync(kit) ? kit : null
}

export function hostConfig(
  env: Env,
  opts: { readonly workspaces: string; readonly socket: string; readonly self: readonly string[] },
): HostConfig {
  const settings = programSettings(env, 'terminal')
  return {
    ...opts,
    runtime:
      env.AINA_TERMINAL_RUNTIME ||
      join(process.platform === 'linux' ? '/run' : tmpdir(), `aina-terminal-${process.pid}`),
    kit: kitFrom(env),
    outputBytes: 1024 * 1024,
    kept: 50,
    fileJobMs: 30_000,
    allowPrivate: list(env.AINA_TERMINAL_ALLOW_PRIVATE),
    gitExpired: terminalWords.gitExpired,
    npmOnlyPackages: terminalWords.npmOnlyPackages,
    explain: (host, why) => terminalWords.refused[why](host),
    given: settings.given,
    read(told: Told): Live {
      const { value, network } = settings.read(told)
      const maxMinutes = value('terminal.max_minutes')
      return {
        limits: {
          commands: value('terminal.commands'),
          processes: value('terminal.processes'),
          memoryMb: value('terminal.memory_mb'),
          diskMb: value('terminal.disk_mb'),
          idleMinutes: value('terminal.idle_minutes'),
          defaultMinutes: Math.min(maxMinutes, value('terminal.minutes')),
          maxMinutes,
        },
        minFreeMb: value('terminal.min_free_mb'),
        timeZone: value('network.timezone'),
        network,
      }
    },
  }
}
