/** An address as its bytes: 4 for IPv4, 16 for IPv6. */
export type Ip = readonly number[]
export type IpRange = readonly [base: Ip, prefix: number]

function parseV4(s: string): Ip | null {
  const parts = s.split('.')
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return null
  return parts.map(Number)
}

function parseV6(raw: string): Ip | null {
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

export const parseIp = (address: string): Ip | null => (address.includes(':') ? parseV6(address) : parseV4(address))

export function within(address: Ip, [base, prefix]: IpRange): boolean {
  if (address.length !== base.length) return false
  for (let bit = 0; bit < prefix; bit += 8) {
    const mask = prefix - bit >= 8 ? 255 : (255 << (8 - (prefix - bit))) & 255
    if (((address[bit / 8] ?? 0) & mask) !== ((base[bit / 8] ?? 0) & mask)) return false
  }
  return true
}

/** A network as it is written, e.g. `10.0.0.0/8`. A single address is a network of one. null: not one. */
export function parseRange(written: string): IpRange | null {
  const [base = '', prefix, extra] = written.split('/')
  const bytes = parseIp(base)
  if (!bytes || extra !== undefined || (prefix !== undefined && !/^\d{1,3}$/.test(prefix))) return null
  const length = prefix === undefined ? bytes.length * 8 : Number(prefix)
  return length <= bytes.length * 8 ? [bytes, length] : null
}
export const range = (written: string): IpRange => {
  const r = parseRange(written)
  if (!r) throw new Error(`bad range ${written}`)
  return r
}

/** Forms that carry an IPv4 address in their last four bytes: judged by that address. */
const v6CarriesV4 = ['::ffff:0:0/96', '64:ff9b::/96'].map(range)
/** The address a connection really goes to. */
export const plainIp = (ip: Ip): Ip => (ip.length === 16 && v6CarriesV4.some((r) => within(ip, r)) ? ip.slice(12) : ip)

/** Whether two ways to write an address lead to the same place. */
export function sameIp(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => parseIp(s)).map((ip) => ip && plainIp(ip))
  return !!x && !!y && x.length === y.length && x.every((byte, i) => byte === y[i])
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

/** Whether this is a public host on the internet, as far as the address alone tells. */
export function isPublicIp(written: Ip): boolean {
  const ip = plainIp(written)
  if (ip.length === 4) return !v4Refused.some((r) => within(ip, r))
  return within(ip, v6Public) && !v6Refused.some((r) => within(ip, r))
}

const standIn = range('198.18.0.0/15')
/**
 * What a proxy tool such as Surge, Clash or sing-box answers in place of a name's address, keeping the
 * real one to itself. Names inside the network get one too, so it says nothing about where they lead.
 */
export function isStandIn(address: string): boolean {
  const ip = parseIp(address)
  return ip !== null && within(ip, standIn)
}

const sixToFour = range('2002::/16')
/**
 * 6to4, a way to carry IPv6 over IPv4 that was retired (RFC 7526). Some sites still list such an address
 * next to the one they are really at.
 */
export function isSixToFour(address: string): boolean {
  const ip = parseIp(address)
  return ip !== null && within(ip, sixToFour)
}

/** What homes, offices and private networks such as Tailscale give out. Only these can be opened. */
const openable = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', 'fc00::/7'].map(range)
/** Inside those, but where clouds keep the credentials of the machine. */
const metadata = ['100.100.100.200', 'fd00:ec2::/32', 'fd20:ce::/32'].map(range)

/** Whether an address may ever be opened: never loopback, link-local, metadata or anything else special. */
export function isOpenableIp(written: Ip): boolean {
  const ip = plainIp(written)
  return openable.some((r) => within(ip, r)) && !metadata.some((r) => within(ip, r))
}
/** Whether a whole network lies where addresses can be opened. */
export const isOpenableRange = (r: IpRange): boolean =>
  openable.some((o) => within(r[0], o) && r[1] >= o[1]) && !metadata.some((m) => within(r[0], m) && r[1] >= m[1])
