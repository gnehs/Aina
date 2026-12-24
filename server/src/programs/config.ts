/** Settings of the programs beside aina: from a page, told over the socket, and from their own environment. */
import {
  type SettingId,
  type SettingTexts,
  type SettingUser,
  type SettingValue,
  settingIds,
  settingRow,
  settingsOf,
} from '../core/settings'
import { setServerLanguage } from '../core/speaking'
import { type OwnName, ownNames } from './reach'

export type Env = Readonly<Record<string, string | undefined>>
export const list = (raw: string | undefined) => (raw ?? '').split(',').flatMap((s) => s.trim() || [])

/** What aina says as soon as it is connected, and again at each change. */
export type Told = {
  /** Set on a page. For all others the program's own environment counts, and then the default. */
  readonly set: SettingTexts
  /** Where Aina is open now, comma-separated. None of these programs may go there. */
  readonly origins: string
}
export const nothingTold: Told = { set: {}, origins: '' }

/** Says whether the program is offered, at the start and each time that changes. */
export function announcer(log: (message: string) => void, state: () => string): () => void {
  let said = ''
  return () => {
    const now = state()
    if (now !== said) log(now)
    said = now
  }
}

export type Network = { readonly own: readonly OwnName[]; readonly realDns: readonly string[] }

/**
 * Every name Aina is open at: `origins`, and what the environment says. None at all when there is no
 * address, or when one of them cannot be read: a program that knows only part of where Aina is would let its
 * guests go to the rest. It then offers nothing.
 */
export function everyOwnName(env: Env, origins: string): readonly OwnName[] {
  const read = ownNames(origins, env.AINA_ORIGIN)
  const own = read.length === list(origins).length + list(env.AINA_ORIGIN).length ? read : []
  // Behind a proxy Aina also answers on the port the host publishes.
  const published = Number(env.AINA_PORT)
  return published > 0 ? [...own, ...own.map((o) => ({ ...o, port: published }))] : own
}

/** How a program reads its settings, with what it was told last. */
export function programSettings(env: Env, by: Exclude<SettingUser, 'aina'>) {
  const { given, under } = settingsOf(env, by)
  return {
    /** What its own environment says, for the settings page to show. */
    given,
    read(told: Told): { value: <I extends SettingId>(id: I) => SettingValue<I>; network: Network } {
      const value = under(told.set)
      // Its log, and whatever it says that nobody asked for.
      setServerLanguage(value('language'))
      return { value, network: { own: everyOwnName(env, told.origins), realDns: value('network.dns') } }
    },
  }
}

/** The part of aina's environment that a program it starts itself gets to see. */
export function envFor(by: Exclude<SettingUser, 'aina'>, env: Env, more: readonly string[]): Record<string, string> {
  const names = [...settingIds.map(settingRow).flatMap((r) => (r.by.includes(by) ? r.env : [])), ...more]
  return Object.fromEntries(names.flatMap((n) => (env[n] ? [[n, env[n]]] : [])))
}
