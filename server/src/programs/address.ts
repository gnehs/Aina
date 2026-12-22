/**
 * Which addresses count as this machine's own. The question is always asked about the address a
 * connection is about to be made to, never about the name in a URL: a name can resolve to anything, and
 * to something else a moment later.
 */
import { existsSync, readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { type IpRange, isOpenableIp, isPublicIp, parseIp, plainIp, within } from '../core/ip'

/** `[address, prefix]` of every interface. A home network often gives each device a public IPv6 address. */
const localNetworks = (): IpRange[] =>
  Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).flatMap((i) => {
      const base = parseIp(i.address)
      const prefix = Number(i.cidr?.split('/')[1])
      return base && Number.isInteger(prefix) ? [[base, prefix] as const] : []
    }),
  )

export function isPublicAddress(address: string, local: readonly IpRange[] = localNetworks()): boolean {
  const written = parseIp(address)
  if (!written) return false
  const ip = plainIp(written)
  return !local.some((r) => within(ip, r)) && isPublicIp(ip)
}

const inContainer = existsSync('/.dockerenv') || existsSync('/run/.containerenv')

/** The gateways in /proc/net/route and /proc/net/ipv6_route: from inside a container, the host. */
export function readGateways(v4: string, v6: string): IpRange[] {
  const bytes = (hex: string) => [...Buffer.from(hex, 'hex')]
  const found = [
    // Written as the processor keeps the number, so back to front.
    ...v4.split('\n').map((l) => bytes(l.split('\t')[2] ?? '').reverse()),
    ...v6.split('\n').map((l) => bytes(l.split(/\s+/)[4] ?? '')),
  ]
  return found.flatMap((ip) => ((ip.length === 4 || ip.length === 16) && ip.some(Boolean) ? [[ip, ip.length * 8]] : []))
}
function gateways(): IpRange[] {
  const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '')
  return inContainer ? readGateways(read('/proc/net/route'), read('/proc/net/ipv6_route')) : []
}

/**
 * Whether an admin's list may open this address. This machine never; in a container, nothing on its own
 * network and no gateway either: that is where the host itself answers. The host's other addresses and
 * other containers' networks cannot be told from here.
 */
export function mayBeOpened(
  address: string,
  local: readonly IpRange[] = [...localNetworks(), ...gateways()],
  container = inContainer,
) {
  const written = parseIp(address)
  if (!written || !isOpenableIp(written)) return false
  const ip = plainIp(written)
  return !local.some(([base, prefix]) => within(ip, [base, container ? prefix : base.length * 8]))
}
