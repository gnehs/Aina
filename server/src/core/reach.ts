/** What agents' browsers and commands, and aina itself, may connect to beyond the default, as people write it. */
import { isOpenableRange, isPublicIp, parseIp, parseRange, plainIp, within } from './ip'

export type Target = { readonly host: string; readonly port: number }

/** An address inside the network that an admin opened: a name, an IP or a network, and ports (none: all). */
export type OpenedAddress = { readonly host: string; readonly ports: readonly number[] }

/** Letters of other scripts become their xn-- form, so what is stored is what a connection asks for. */
function hostName(raw: string): string | null {
  const name = raw.trim().toLowerCase().replace(/\.$/, '')
  if (!name || name.length > 253 || /[\s/:@?#\\%[\]*]/.test(name) || !URL.canParse(`http://${name}/`)) return null
  const { hostname } = new URL(`http://${name}/`)
  return /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/.test(hostname) ? hostname : null
}

export type BadHost = 'not_a_host' | 'public' | 'never'
/** The host of an opened address. A name is taken as it is: where it leads is judged at each connection. */
export function readOpenHost(raw: string): { readonly host: string } | { readonly problem: BadHost } {
  const written = raw.trim().toLowerCase()
  const range = parseRange(written)
  if (range) {
    if (isOpenableRange(range)) return { host: written }
    return { problem: isPublicIp(range[0]) ? 'public' : 'never' }
  }
  const host = hostName(written)
  if (!host || /^[\d.]+$/.test(host)) return { problem: 'not_a_host' }
  return host === 'localhost' || host.endsWith('.localhost') ? { problem: 'never' } : { host }
}

const isRange = (host: string) => parseRange(host) !== null

/** Whether an opened address covers this connection. `address` is where the name led; null before it is asked. */
export function opens(entry: OpenedAddress, target: Target, address: string | null): boolean {
  if (entry.ports.length && !entry.ports.includes(target.port)) return false
  const range = parseRange(entry.host)
  if (!range) return entry.host === target.host
  const ip = parseIp(address ?? target.host)
  return ip !== null && within(plainIp(ip), range)
}

/**
 * A site a project's commands may reach: `github.com`, or `*.pypi.org` for the names under it. Without a
 * port it means the web's own, 80 and 443.
 */
export function readSite(raw: string): string | null {
  const m = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .match(/^(\*\.)?([^:]+?)(?::(\d{1,5}))?$/)
  const host = hostName(m?.[2] ?? '')
  const port = m?.[3] ? Number(m[3]) : null
  if (!host || isRange(host) || /^[\d.]+$/.test(host) || (port !== null && (port < 1 || port > 65535))) return null
  // One label is a name inside the network, and `*.com` is not one site.
  if (!host.includes('.')) return null
  return `${m?.[1] ?? ''}${host}${port === null || port === 80 || port === 443 ? '' : `:${port}`}`
}

/** Where aina itself may send something: a site, or a machine inside the network by its name or IP. */
export function readDestination(raw: string): string | null {
  const site = readSite(raw)
  if (site) return site
  const m = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .match(/^([^:]+)(?::(\d{1,5}))?$/)
  const read = readOpenHost(m?.[1] ?? '')
  const port = m?.[2] ? Number(m[2]) : 80
  return 'host' in read && port > 0 && port < 65536 ? siteOf({ host: read.host, port }) : null
}

export function siteCovers(site: string, { host, port }: Target): boolean {
  const [name = '', own] = site.split(':')
  if (own === undefined ? port !== 80 && port !== 443 : port !== Number(own)) return false
  return name.startsWith('*.') ? host.endsWith(name.slice(1)) && host.length >= name.length : host === name
}
/** The site that would cover this connection and nothing else. */
export const siteOf = ({ host, port }: Target): string => (port === 80 || port === 443 ? host : `${host}:${port}`)

/** Why a connection was turned away. */
export const refusals = [
  /** Aina itself, or a web page an agent made. */
  'aina',
  /** This machine, its containers' own network, or a cloud's metadata. */
  'never',
  /** Inside the network, and not opened. */
  'not_opened',
  /** A site the project has not allowed. */
  'not_listed',
  /** A proxy tool answered with an address of its own. */
  'stand_in',
] as const
export type Refusal = (typeof refusals)[number]

export type Origin = { readonly origin: string; readonly target: Target; readonly secure: boolean }
/** The origin of a page as a browser writes it, or null for one that is nobody's: `null`, `file:`, `data:`. */
export function readOrigin(written: string | null): Origin | null {
  if (written === null || !/^https?:\/\//.test(written) || !URL.canParse(written)) return null
  const url = new URL(written)
  if (url.origin !== written) return null
  const secure = url.protocol === 'https:'
  return { origin: written, secure, target: { host: url.hostname, port: Number(url.port || (secure ? 443 : 80)) } }
}
