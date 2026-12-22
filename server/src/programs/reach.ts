/**
 * What a browser, or a project's commands, may connect to. Public hosts, or only the sites a project
 * allows; addresses inside the network only when an admin opened them; Aina itself and this machine never.
 */
import { isPublicIp, parseIp, sameIp } from '../core/ip'
import { type OpenedAddress, opens, siteCovers, type Target } from '../core/reach'
import { isPublicAddress, mayBeOpened } from './address'
import { type Lookup, type Policy, resolveWith } from './proxy'

/** Aina's own names, `*` for any one label or part of it, and the ports it is opened on. */
export type OwnName = { readonly host: string; readonly port: number }

/**
 * Those in AINA_ORIGIN, and in AINA_APP_ORIGIN the names of every web page an agent made, with `*` for
 * the part that differs.
 */
export const ownNames = (...origins: readonly (string | undefined)[]): OwnName[] =>
  origins
    .flatMap((list) => list?.split(',') ?? [])
    .flatMap((o) => {
      const url = o.trim().replace('{app}', 'any--app')
      if (!URL.canParse(url)) return []
      const u = new URL(url)
      const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80)
      // An IPv6 address stands in brackets in a URL and nowhere else.
      return [{ host: u.hostname.replace('any--app', '*').replace(/^\[(.*)\]$/, '$1'), port }]
    })

const isNamed = (name: string, host: string) => {
  const [before = '', after] = name.split('*')
  if (after === undefined) return name === host
  return host.length > name.length - 1 && host.startsWith(before) && host.endsWith(after)
}

const ownAddressesMs = 60_000
/** Sooner when a name of Aina's own could not be looked up. */
const askAgainMs = 5_000

/** The parts of a policy that hold for the whole program. `own` also covers where those names lead. */
export function createReach(
  opts: Lookup & {
    readonly own: readonly OwnName[]
    /** `host:port`, from how the program was started. Beats every other rule. */
    readonly allowPrivate: readonly string[]
    /** What the machine allows to be opened at all. Tests, which have only loopback, say so themselves. */
    readonly mayOpen?: (address: string) => boolean
  },
) {
  const mayOpen = opts.mayOpen ?? mayBeOpened
  /** Where each of Aina's names led when it last led anywhere: a failed lookup does not open Aina. */
  const led = new Map<string, readonly string[]>()
  let asked: { until: number; done: Promise<void> } | null = null
  async function isOwnAddress(address: string, port: number): Promise<boolean> {
    if (!asked || Date.now() > asked.until) {
      const round = { until: Date.now() + ownAddressesMs, done: Promise.resolve() }
      round.done = Promise.all(
        [...new Set(opts.own.map((o) => o.host))].map(async (name) => {
          const found = await resolveWith(opts, name.replace('*', 'any--app')).catch(() => [])
          if (typeof found !== 'string' && found.length) led.set(name, found)
          else round.until = Date.now() + askAgainMs
        }),
      ).then(() => undefined)
      asked = round
    }
    await asked.done
    return opts.own.some((o) => o.port === port && (led.get(o.host) ?? []).some((a) => sameIp(a, address)))
  }

  return {
    lookup: { resolve: opts.resolve, realDns: opts.realDns, resolveReal: opts.resolveReal } as Lookup,
    /** `sites` null: any public host. Both are asked at each connection, so a change counts at once. */
    policy(may: { sites(): readonly string[] | null; opened(): readonly OpenedAddress[] }): Policy {
      const listed = (t: Target) => {
        const sites = may.sites()
        return sites === null || sites.some((s) => siteCovers(s, t))
      }
      return {
        trusts: (t) => opts.allowPrivate.includes(`${t.host}:${t.port}`),
        byName(t) {
          if (opts.own.some((o) => isNamed(o.host, t.host))) return 'aina'
          if (listed(t) || may.opened().some((a) => opens(a, t, null))) return null
          const ip = parseIp(t.host)
          return ip && !isPublicIp(ip) ? (mayOpen(t.host) ? 'not_opened' : 'never') : 'not_listed'
        },
        async byAddress(t, address) {
          // Also where Aina's own name leads to a public address: behind a CDN that is many sites' address.
          if (isPublicAddress(address)) return null
          if (!mayOpen(address)) return 'never'
          if (await isOwnAddress(address, t.port)) return 'aina'
          return may.opened().some((a) => opens(a, t, address)) ? null : 'not_opened'
        },
      }
    },
  }
}
export type Reach = ReturnType<typeof createReach>
