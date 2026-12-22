/**
 * Which addresses count as this machine's own. The question is always asked about the address a
 * connection is about to be made to, never about the name in a URL: a name can resolve to anything, and
 * to something else a moment later.
 */
import { existsSync } from 'node:fs'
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

/**
 * Whether an admin's list may open this address. This machine never; in a container, nothing on its own
 * network either: that is where Aina's other programs and the host itself answer.
 */
export function mayBeOpened(address: string, local: readonly IpRange[] = localNetworks(), container = inContainer) {
  const written = parseIp(address)
  if (!written || !isOpenableIp(written)) return false
  const ip = plainIp(written)
  return !local.some(([base, prefix]) => within(ip, [base, container ? prefix : base.length * 8]))
}
