/**
 * How everything that leaves for the network is connected, for the browser, for a project's commands and
 * for what aina sends itself: resolve once, refuse unless the policy allows every answer, then connect to
 * the address that was checked. A name that changes its answer afterwards changes nothing.
 */
import { lookup, Resolver } from 'node:dns/promises'
import { connect, isIP, type Socket } from 'node:net'
import { isSixToFour, isStandIn } from '../core/ip'
import type { Refusal, Target } from '../core/reach'

export type Policy = {
  /** Asked with the name alone, before it is looked up: a name is itself a way to send something out. */
  readonly byName: (target: Target) => Refusal | null
  /** Asked about each address the name led to, and again when the policy changes. */
  readonly byAddress: (target: Target, address: string) => Promise<Refusal | null>
  /** Opened by whoever started the program: connected to wherever it leads, stand-ins included. */
  readonly trusts: (target: Target) => boolean
}
export type Lookup = {
  readonly resolve?: (host: string) => Promise<readonly string[]>
  /** DNS servers to ask for the real address when this machine gives a stand-in. None: the name is refused. */
  readonly realDns?: () => readonly string[]
  readonly resolveReal?: (host: string) => Promise<readonly string[]>
  /** Connects to an address that was checked. */
  readonly connect?: typeof connectTo
}
export type DialOptions = Lookup & { readonly policy: Policy }
/** There is no such name, or nobody answers there. */
export type Unreachable = 'no_name' | 'no_answer'
export class Unreached extends Error {
  constructor(readonly why: Unreachable) {
    super(why)
  }
}

const connectMs = 15_000

const systemResolve = async (host: string) => (await lookup(host, { all: true, verbatim: false })).map((a) => a.address)

async function askServers(servers: readonly string[], host: string): Promise<readonly string[]> {
  const dns = new Resolver({ timeout: 3_000, tries: 2 })
  dns.setServers(servers)
  const found = await Promise.all([dns.resolve4(host).catch(() => []), dns.resolve6(host).catch(() => [])])
  return found.flat()
}

/** Where a name really leads, or 'stand_in' when only a proxy tool's own address is known for it. */
export async function resolveWith(l: Lookup, host: string): Promise<readonly string[] | 'stand_in'> {
  const addresses = await (l.resolve ?? systemResolve)(host)
  if (isIP(host) || !addresses.some(isStandIn)) return addresses
  const servers = l.realDns?.() ?? []
  if (!servers.length && !l.resolveReal) return 'stand_in'
  return (l.resolveReal ?? ((h) => askServers(servers, h)))(host)
}

/** Whether a connection already made is still one the policy allows, now that it may have changed: null, or why not. */
export const refusedNow = async (policy: Policy, target: Target, address: string): Promise<Refusal | null> =>
  policy.trusts(target) ? null : (policy.byName(target) ?? (await policy.byAddress(target, address)))

const noName = (): never => {
  throw new Unreached('no_name')
}

/** The addresses that may be connected to for this host, or why there are none. */
async function allowed(target: Target, o: DialOptions): Promise<readonly string[] | Refusal> {
  const { host } = target
  if (o.policy.trusts(target)) return (o.resolve ?? systemResolve)(host).catch(noName)
  const refused = o.policy.byName(target)
  if (refused) return refused
  const found = await resolveWith(o, host).catch(noName)
  if (typeof found === 'string') return found
  if (!found.length) return noName()
  // Never connected to, so beside another address it says nothing against the name. Alone it is refused.
  const others = found.filter((a) => !isSixToFour(a))
  const addresses = others.length ? others : found
  for (const a of addresses) {
    const why = await o.policy.byAddress(target, a)
    if (why) return why
  }
  return addresses
}

/** One connection, to an address that was checked. */
export function connectTo(
  where: { readonly host: string; readonly port: number } | { readonly path: string },
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(where)
    const timer = setTimeout(() => socket.destroy(new Error('timeout')), connectMs)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
  })
}

/** A connection to one of the target's addresses, or why there may be none. Throws `Unreached` when it may and still is not. */
export async function dial(
  target: Target,
  o: DialOptions,
): Promise<{ readonly socket: Socket; readonly address: string } | Refusal> {
  const addresses = await allowed(target, o)
  if (typeof addresses === 'string') return addresses
  for (const address of addresses) {
    const socket = await (o.connect ?? connectTo)({ host: address, port: target.port }).catch(() => null)
    if (socket) return { socket, address }
  }
  throw new Unreached('no_answer')
}
