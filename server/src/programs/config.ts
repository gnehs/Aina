/** Settings from the environment that more than one program reads. */
import { type OwnName, ownNames } from './reach'

export type Env = Readonly<Record<string, string | undefined>>
export const positive = (raw: string | undefined, fallback: number) => {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
export const list = (raw: string | undefined) => (raw ?? '').split(',').flatMap((s) => s.trim() || [])

/**
 * No names at all when AINA_ORIGIN is missing, or when one address in it cannot be read: a program that
 * knows only part of where Aina is would let its guests go to the rest. It then offers nothing.
 *
 * AINA_BROWSER_DNS is what AINA_DNS was called while only the browser had it.
 */
export function networkFrom(env: Env): { readonly own: readonly OwnName[]; readonly realDns: readonly string[] } {
  const read = ownNames(env.AINA_ORIGIN)
  const own = read.length === list(env.AINA_ORIGIN).length ? read : []
  // Behind a proxy Aina also answers on the port the host publishes.
  const published = Number(env.AINA_PORT)
  return {
    own: published > 0 ? [...own, ...own.map((o) => ({ ...o, port: published }))] : own,
    realDns: list(env.AINA_DNS || env.AINA_BROWSER_DNS),
  }
}
