/** Settings of the browser part, from the environment only: nothing a person or an agent can reach sets them. */
import { text } from '../core/text'
import { type Env, list, networkFrom, positive } from '../programs/config'
import type { HostConfig } from './host'
import { findChromium } from './launch'
import type { GraphicsReport } from './protocol'

const graphics = (raw: string | undefined): GraphicsReport['asked'] =>
  raw === 'auto' || raw === 'intel' || raw === 'nvidia' ? raw : 'off'

export const maxDownloadBytes = 2 * 1024 ** 3

export function hostConfig(env: Env, opts: { users: string; socket: string }): HostConfig {
  return {
    ...opts,
    chromium: findChromium(env.AINA_CHROMIUM || null),
    graphics: graphics(env.AINA_BROWSER_GPU),
    ...networkFrom(env),
    allowPrivate: list(env.AINA_BROWSER_ALLOW_PRIVATE),
    maxBrowsers: positive(env.AINA_BROWSER_MAX, 4),
    maxPerPerson: positive(env.AINA_BROWSER_MAX_PER_PERSON, 2),
    maxMemoryMb: positive(env.AINA_BROWSER_MEMORY_MB, 4096),
    idleMs: positive(env.AINA_BROWSER_IDLE_MINUTES, 10) * 60_000,
    maxDownloadBytes,
    words: text.browser.page,
  }
}
