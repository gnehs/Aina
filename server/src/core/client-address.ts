import { BlockList, isIP } from 'node:net'

/**
 * Which proxies in front of Aina may say who the client is (AINA_TRUSTED_PROXIES):
 *   none    X-Forwarded-For is ignored; the connection's address is the client.
 *   hops    that many proxies always sit in front: the client is the address they saw.
 *   list    the connection, and each X-Forwarded-For entry from the right, is skipped while it is
 *           one of these addresses or ranges; the first other address is the client.
 */
export type TrustedProxies =
  | { readonly kind: 'none' }
  | { readonly kind: 'hops'; readonly hops: number }
  | { readonly kind: 'list'; readonly list: BlockList; readonly source: string }

/** "2" → two hops; "10.0.0.0/8, ::1" → those addresses; empty → none. null when it does not parse. */
export function parseTrustedProxies(value: string | undefined): TrustedProxies | null {
  const raw = (value ?? '').trim()
  if (!raw) return { kind: 'none' }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw)
    return hops === 0 ? { kind: 'none' } : { kind: 'hops', hops }
  }
  const list = new BlockList()
  for (const entry of raw.split(',').map((e) => e.trim())) {
    const [address = '', bits] = entry.split('/')
    const family = isIP(address)
    if (!family) return null
    const type = family === 6 ? 'ipv6' : 'ipv4'
    if (bits === undefined) list.addAddress(address, type)
    else if (/^\d+$/.test(bits) && Number(bits) <= (family === 6 ? 128 : 32))
      list.addSubnet(address, Number(bits), type)
    else return null
  }
  return { kind: 'list', list, source: raw }
}

/** "::ffff:10.0.0.1" → "10.0.0.1", so one client is one key whichever way the socket spells it. */
const plain = (address: string) => {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1]
  return mapped ?? address
}

const trusted = (list: BlockList, address: string) => {
  const family = isIP(address)
  return family !== 0 && list.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

/** Headers a proxy adds. Seeing one while no proxy is declared means the connection is probably a proxy. */
const proxyHeaders = ['x-forwarded-for', 'forwarded', 'x-real-ip'] as const

export type ClientAddress =
  /** The client's own address, as far as the declared proxies can tell. */
  | { readonly known: true; readonly ip: string }
  /** Probably a proxy's address, shared by everyone behind it: never used to tell clients apart. */
  | { readonly known: false; readonly ip: string | null }

export function clientAddress(headers: Headers, connection: string | null, trust: TrustedProxies): ClientAddress {
  if (!connection) return { known: false, ip: null }
  const conn = plain(connection)
  if (trust.kind === 'none') {
    return proxyHeaders.some((h) => headers.has(h)) ? { known: false, ip: conn } : { known: true, ip: conn }
  }
  const forwarded = (headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => plain(s.trim()))
    .filter((s) => isIP(s) !== 0)
  const chain = [...forwarded, conn]
  if (trust.kind === 'hops') {
    const client = chain[chain.length - 1 - trust.hops]
    return client ? { known: true, ip: client } : { known: false, ip: conn }
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const hop = chain[i] ?? ''
    if (!trusted(trust.list, hop)) return { known: true, ip: hop }
  }
  return { known: false, ip: conn }
}
