/** Settings of the browser part, from the environment only: nothing a person or an agent can reach sets them. */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from '../core/text'
import type { HostConfig } from './host'
import { findChromium } from './launch'
import type { GraphicsReport } from './protocol'

type Env = Readonly<Record<string, string | undefined>>
const positive = (raw: string | undefined, fallback: number) => {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
const list = (raw: string | undefined) => (raw ?? '').split(',').flatMap((s) => s.trim() || [])
const graphics = (raw: string | undefined): GraphicsReport['asked'] =>
  raw === 'auto' || raw === 'intel' || raw === 'nvidia' ? raw : 'off'

/**
 * Aina's own names, which the browser must not open wherever they lead: those in AINA_ORIGIN, and in
 * AINA_APP_ORIGIN the names of every web page an agent made, with `*` for the part that differs.
 */
export const hostsOf = (...origins: readonly (string | undefined)[]) =>
  origins
    .flatMap((list) => list?.split(',') ?? [])
    .flatMap((o) => {
      const url = o.trim().replace('{app}', 'any--app')
      return URL.canParse(url) ? [new URL(url).hostname.replace('any--app', '*')] : []
    })

export const maxDownloadBytes = 2 * 1024 ** 3

export function hostConfig(
  env: Env,
  opts: { users: string; socket: string; denyHosts: readonly string[] },
): HostConfig {
  return {
    ...opts,
    chromium: findChromium(env.AINA_CHROMIUM || null),
    graphics: graphics(env.AINA_BROWSER_GPU),
    allowPrivate: list(env.AINA_BROWSER_ALLOW_PRIVATE),
    realDns: list(env.AINA_BROWSER_DNS),
    maxBrowsers: positive(env.AINA_BROWSER_MAX, 4),
    maxPerPerson: positive(env.AINA_BROWSER_MAX_PER_PERSON, 2),
    maxMemoryMb: positive(env.AINA_BROWSER_MEMORY_MB, 2048),
    idleMs: positive(env.AINA_BROWSER_IDLE_MINUTES, 10) * 60_000,
    maxDownloadBytes,
    words: text.browser.page,
  }
}

/** A Unix socket's path may hold about 100 bytes, so it cannot live deep in the data folder. */
export const ownSocketPath = () =>
  join(tmpdir(), `aina-browser-${process.pid}-${crypto.randomUUID().slice(0, 8)}`, 'b.sock')
