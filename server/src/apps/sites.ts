import type { AppPlace } from '../core/apps'
import { text } from '../core/text'

/**
 * The addresses apps are opened at. Each has its own origin, one label deep under a name of the
 * operator's choosing, and a second one for previews, so a version nobody published shares neither
 * cookies nor storage with the one people use.
 */
export type AppSites = {
  origin(place: AppPlace): string
  /** Which app a Host header names, or null when it is not an app's address. */
  placeOf(host: string): AppPlace | null
}

const slot = '{app}'
const previewSuffix = '-preview'
const local = /^(localhost|127\.0\.0\.1|\[::1\])$/

/** `own` are the hosts of Aina itself, which are never an app's even when the pattern fits them. */
export function createAppSites(pattern: string, own: readonly string[]): AppSites {
  const { protocol, host } = new URL(pattern.replace(slot, 'x'))
  // `x` is lower case and has no port of its own, so what is around it is the rest of every host.
  const [before = '', after = ''] = pattern
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .split(slot)
  const label = new RegExp(`^${RegExp.escape(before)}([a-z0-9-]+)${RegExp.escape(after)}$`)
  if (!label.test(host)) throw new Error(text.cli.badAppOrigin(pattern))
  return {
    origin: (p) => `${protocol}//${before}${p.label}${p.preview ? previewSuffix : ''}${after}`,
    placeOf(given) {
      const host = given.toLowerCase()
      const found = own.includes(host) ? undefined : host.match(label)?.[1]
      if (!found) return null
      const preview = found.endsWith(previewSuffix)
      return { label: preview ? found.slice(0, -previewSuffix.length) : found, preview }
    },
  }
}

/**
 * AINA_APP_ORIGIN, or `*.localhost` while Aina itself is only opened on this machine. null: apps can be
 * written and built but not opened, because there is no address that would keep them apart.
 */
export function appSitesFor(pattern: string | null, origins: readonly string[], port: number): AppSites | null {
  const own = origins.map((o) => new URL(o).host)
  if (pattern !== null) {
    const shape = /^https?:\/\/[a-z0-9-]*\{app\}[a-z0-9-]*(\.[a-z0-9-]+)+(:\d+)?\/*$/i
    if (!shape.test(pattern)) throw new Error(text.cli.badAppOrigin(pattern))
    return createAppSites(pattern, own)
  }
  return origins.every((o) => local.test(new URL(o).hostname))
    ? createAppSites(`http://${slot}.localhost:${port}`, own)
    : null
}
