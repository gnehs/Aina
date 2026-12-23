/** Settings of the browser part. How it was started decides some; the settings pages decide the rest. */
import { browserWords } from '../core/text-programs'
import { type Env, list, type Network, programSettings, type Told } from '../programs/config'
import type { HostConfig } from './host'
import { findChromium } from './launch'
import type { GraphicsReport } from './protocol'

export const maxDownloadBytes = 2 * 1024 ** 3

/** What an admin may change while the program runs. */
export type Live = {
  readonly graphics: GraphicsReport['asked']
  readonly maxBrowsers: number
  readonly maxPerPerson: number
  readonly maxMemoryMb: number
  readonly idleMs: number
  readonly timeZone: string | null
  readonly network: Network
}

export function hostConfig(env: Env, opts: { users: string; socket: string }): HostConfig {
  const settings = programSettings(env, 'browser')
  return {
    ...opts,
    chromium: findChromium(env.AINA_CHROMIUM || null),
    h264: env.AINA_H264 || null,
    allowPrivate: list(env.AINA_BROWSER_ALLOW_PRIVATE),
    maxDownloadBytes,
    words: browserWords.page,
    given: settings.given,
    read(told: Told): Live {
      const { value, network } = settings.read(told)
      return {
        graphics: value('browser.gpu'),
        maxBrowsers: value('browser.max'),
        maxPerPerson: value('browser.max_per_person'),
        maxMemoryMb: value('browser.memory_mb'),
        idleMs: value('browser.idle_minutes') * 60_000,
        timeZone: value('network.timezone'),
        network,
      }
    },
  }
}
