/**
 * What a browser, or a project's commands, may connect to. Public hosts, or only the sites a project
 * allows; addresses inside the network only when an admin opened them; Aina itself and this machine never.
 */
import { isPublicIp, parseIp } from '../core/ip'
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
      return [{ host: u.hostname.replace('any--app', '*'), port }]
    })

const isNamed = (name: string, host: string) => {
  const [before = '', after] = name.split('*')
  if (after === undefined) return name === host
  return host.length > name.length - 1 && host.startsWith(before) && host.endsWith(after)
}

const ownAddressesMs = 60_000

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
  let known: { at: number; addresses: Promise<{ address: string; port: number }[]> } | null = null
  function ownAddresses() {
    if (!known || Date.now() - known.at > ownAddressesMs) {
      const addresses = opts.own.map(async ({ host, port }) => {
        const found = await resolveWith(opts, host.replace('*', 'any--app')).catch(() => [])
        return typeof found === 'string' ? [] : found.map((address) => ({ address, port }))
      })
      known = { at: Date.now(), addresses: Promise.all(addresses).then((a) => a.flat()) }
    }
    return known.addresses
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
          if (isPublicAddress(address)) return null
          if (!mayOpen(address)) return 'never'
          const own = (await ownAddresses()).some((o) => o.address === address && o.port === t.port)
          if (own) return 'aina'
          return may.opened().some((a) => opens(a, t, address)) ? null : 'not_opened'
        },
      }
    },
  }
}
export type Reach = ReturnType<typeof createReach>
