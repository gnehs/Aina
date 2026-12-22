/**
 * Which addresses the browser may connect to. The question is asked about the address a connection is
 * about to be made to, never about the name in a URL: a name can resolve to anything, and to something
 * else a moment later.
 */
import { networkInterfaces } from 'node:os'

/** An address as its bytes: 4 for IPv4, 16 for IPv6. */
type Bytes = readonly number[]
type Range = readonly [base: Bytes, prefix: number]

function parseV4(s: string): Bytes | null {
  const parts = s.split('.')
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return null
  return parts.map(Number)
}

function parseV6(raw: string): Bytes | null {
  let s = raw.replace(/%.*$/, '')
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  if (dotted) {
    const v4 = parseV4(dotted[2] ?? '')
    if (!v4) return null
    const [a = 0, b = 0, c = 0, d = 0] = v4
    s = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const groups = (h: string | undefined) => (h ? h.split(':') : [])
  const [head, tail] = [groups(halves[0]), groups(halves[1])]
  const missing = 8 - head.length - tail.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const all = [...head, ...Array<string>(missing).fill('0'), ...tail]
  if (!all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null
  return all.flatMap((g) => [Number.parseInt(g, 16) >> 8, Number.parseInt(g, 16) & 255])
}

const parse = (address: string): Bytes | null => (address.includes(':') ? parseV6(address) : parseV4(address))

function within(address: Bytes, [base, prefix]: Range): boolean {
  if (address.length !== base.length) return false
  for (let bit = 0; bit < prefix; bit += 8) {
    const mask = prefix - bit >= 8 ? 255 : (255 << (8 - (prefix - bit))) & 255
    if (((address[bit / 8] ?? 0) & mask) !== ((base[bit / 8] ?? 0) & mask)) return false
  }
  return true
}

/** A network from how it is written, e.g. `10.0.0.0/8`. */
export const range = (cidr: string): Range => {
  const [base = '', prefix = ''] = cidr.split('/')
  const bytes = parse(base)
  if (!bytes) throw new Error(`bad range ${cidr}`)
  return [bytes, Number(prefix)]
}

/** Everything in IPv4 that is not an ordinary public host (IANA special-purpose registry). */
const v4Refused = [
  ...['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12'],
  ...['192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24'],
  ...['203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4'],
].map(range)

/** IPv6 hands out public addresses only from here, and these parts of it still are not public hosts. */
const v6Public = range('2000::/3')
const v6Refused = ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'].map(range)
/** Forms that carry an IPv4 address in their last four bytes: judged by that address. */
const v6CarriesV4 = ['::ffff:0:0/96', '64:ff9b::/96'].map(range)

const standIn = range('198.18.0.0/15')
/**
 * What a proxy tool such as Surge, Clash or sing-box answers in place of a name's address, keeping the
 * real one to itself. Names inside the network get one too, so it says nothing about where they lead.
 */
export function isStandIn(address: string): boolean {
  const bytes = parse(address)
  return bytes !== null && within(bytes, standIn)
}

/** Networks this machine is on. A home network often gives every device a public IPv6 address. */
const localNetworks = (): Range[] =>
  Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).flatMap((i) => {
      const base = parse(i.address)
      const prefix = Number(i.cidr?.split('/')[1])
      return base && Number.isInteger(prefix) ? [[base, prefix] as const] : []
    }),
  )

/** Whether this address is a public host on the internet: not this machine, its networks, or anything special. */
export function isPublicAddress(address: string, local: readonly Range[] = localNetworks()): boolean {
  const bytes = parse(address)
  if (!bytes) return false
  if (bytes.length === 16 && v6CarriesV4.some((r) => within(bytes, r))) {
    return isPublicAddress(bytes.slice(12).join('.'), local)
  }
  if (local.some((r) => within(bytes, r))) return false
  if (bytes.length === 4) return !v4Refused.some((r) => within(bytes, r))
  return within(bytes, v6Public) && !v6Refused.some((r) => within(bytes, r))
}
