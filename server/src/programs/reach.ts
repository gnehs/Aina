/**
 * What a browser, or a project's commands, may connect to. Public hosts, or only the sites a project
 * allows; addresses inside the network only when an admin opened them; Aina itself and this machine never.
 */
import { isPublicIp, parseIp, sameIp } from '../core/ip'
import { type OpenedAddress, opens, siteCovers, type Target } from '../core/reach'
import { isPublicAddress, mayBeOpened } from './address'
import { type Lookup, type Policy, resolveWith } from './dial'

/** Aina's own names, and the ports it is opened on. */
export type OwnName = { readonly host: string; readonly port: number }

/** Those in AINA_ORIGIN. The apps agents write are at the same names, so this keeps them out of reach too. */
export const ownNames = (...origins: readonly (string | undefined)[]): OwnName[] =>
  origins
    .flatMap((list) => list?.split(',') ?? [])
    .flatMap((o) => {
      const url = o.trim()
      if (!URL.canParse(url)) return []
      const u = new URL(url)
      // `localhost:3000` is a URL of its own kind, with no host in it.
      if (!/^https?:$/.test(u.protocol)) return []
      const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80)
      // An IPv6 address stands in brackets in a URL and nowhere else.
      return [{ host: u.hostname.replace(/^\[(.*)\]$/, '$1'), port }]
    })

/**
 * What stands for Aina inside a project's work folder. Only a proxy that is told where it leads knows it
 * (`inner` in proxy.ts), which is the terminal's. To everything else that goes out it is Aina, and closed,
 * whatever the network's own DNS says about it.
 */
export const insideName = 'aina.internal'

const ownAddressesMs = 60_000
/** Sooner when a name of Aina's own could not be looked up. */
const askAgainMs = 5_000

/**
 * The parts of a policy that hold for the whole program. `own` also covers where those names lead. What is
 * learned later joins it and nothing leaves: a name taken off Aina's list may go on leading to Aina.
 */
export function createReach(
  opts: Lookup & {
    /** What is known at the start. `learn` adds to it. */
    readonly own: readonly OwnName[]
    /** `host:port`, from how the program was started. Beats every other rule. */
    readonly allowPrivate: readonly string[]
    /** What the machine allows to be opened at all. Tests, which have only loopback, say so themselves. */
    readonly mayOpen?: (address: string) => boolean
  },
) {
  const mayOpen = opts.mayOpen ?? mayBeOpened
  const own = new Map<string, OwnName>()
  /** Where each of Aina's names led when it last led anywhere: a failed lookup does not open Aina. */
  const led = new Map<string, readonly string[]>()
  /** Whether what was said last could be read. */
  let told = false
  let asked: { until: number; done: Promise<void> } | null = null
  function learn(names: readonly OwnName[]) {
    told = names.length > 0
    for (const o of names) own.set(`${o.host} ${o.port}`, o)
    asked = null
  }
  learn(opts.own)
  async function isOwnAddress(address: string, port: number): Promise<boolean> {
    if (!asked || Date.now() > asked.until) {
      const round = { until: Date.now() + ownAddressesMs, done: Promise.resolve() }
      round.done = Promise.all(
        [...new Set([...own.values()].map((o) => o.host))].map(async (name) => {
          const found = await resolveWith(opts, name).catch(() => [])
          if (typeof found !== 'string' && found.length) led.set(name, found)
          else round.until = Date.now() + askAgainMs
        }),
      ).then(() => undefined)
      asked = round
    }
    await asked.done
    return [...own.values()].some((o) => o.port === port && (led.get(o.host) ?? []).some((a) => sameIp(a, address)))
  }

  return {
    /**
     * Where Aina is now. It counts from the next connection on; open ones have to be rechecked. None: it was
     * not said, or could not be read.
     */
    learn,
    /** Without every address of Aina's, nothing here can keep anything away from it. */
    knowsAina: () => told,
    lookup: {
      resolve: opts.resolve,
      realDns: opts.realDns,
      resolveReal: opts.resolveReal,
      connect: opts.connect,
    } as Lookup,
    /** `sites` null: any public host. Both are asked at each connection, so a change counts at once. */
    policy(may: { sites(): readonly string[] | null; opened(): readonly OpenedAddress[] }): Policy {
      const listed = (t: Target) => {
        const sites = may.sites()
        return sites === null || sites.some((s) => siteCovers(s, t))
      }
      return {
        trusts: (t) => opts.allowPrivate.includes(`${t.host}:${t.port}`),
        byName(t) {
          // Not told where Aina is, it could not keep anyone away from it: then nothing is reached.
          if (!told || t.host === insideName || [...own.values()].some((o) => o.host === t.host)) return 'aina'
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
