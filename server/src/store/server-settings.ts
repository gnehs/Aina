import { readFileSync } from 'node:fs'
import { settingWords } from '../core/setting-words'
import {
  type GivenSettings,
  givenBy,
  isSettingId,
  meaning,
  programOf,
  type SettingId,
  type SettingTexts,
  type SettingValue,
  settingRow,
} from '../core/settings'
import { text } from '../core/text'
import type { AinaDb } from './aina-db'
import type { ServerSecrets } from './server-secrets'
import type { SettingChanger } from './settings'

/** `unknown`: of a program with an environment of its own, which nobody could ask. The text is aina's guess. */
export type SettingFrom = 'stored' | 'env' | 'default' | 'unknown'
export type SettingNow = {
  readonly text: string
  readonly from: SettingFrom
  /** The variable that says it. Only `from` the environment. */
  readonly name: string | null
}
export type SettingsAfter = <I extends SettingId>(id: I) => SettingValue<I>

/** What the programs beside aina have in an environment of their own. null: they have aina's. */
export type Beside = Readonly<Record<'browser' | 'terminal', GivenSettings | 'unknown' | null>>
/** As much as can be told without asking them: whether they have one. */
export const besideOf = (env: Readonly<Record<string, string | undefined>>): Beside => ({
  browser: env.AINA_BROWSER_SOCKET?.trim() ? 'unknown' : null,
  terminal: env.AINA_TERMINAL_SOCKET?.trim() ? 'unknown' : null,
})

/** In the settings table a secret only says whether there is one; it is itself in server_secrets. */
const kept = 'set'
const isSecret = (id: SettingId) => settingRow(id).type.kind === 'secret'

/**
 * The server's settings as they are now: what a page or a server command stored, else what the
 * environment says, else the default. Whoever needs one asks each time, so a change counts at once.
 * Nothing stored can keep the server from starting: a value that is no longer good gives way to the last
 * one that was, and `problems` says so.
 */
export function createServerSettings(deps: {
  readonly aina: AinaDb
  readonly secrets: ServerSecrets
  readonly env: Readonly<Record<string, string | undefined>>
  /** Beats the environment. Tests say it this way. */
  readonly given?: SettingTexts
  /** Where this machine calls for another default than the table's. */
  readonly defaults?: SettingTexts
}) {
  const { aina, secrets } = deps
  const read = givenBy(deps.env, 'aina', (path) => readFileSync(path, 'utf8'))
  // The programs' own settings too: started from here, they get this environment.
  const all = [givenBy(deps.env, 'browser'), givenBy(deps.env, 'terminal'), read]
  const given: SettingTexts = Object.assign({}, ...all.map((g) => g.values), deps.given)
  const names: GivenSettings['names'] = Object.assign({}, ...all.map((g) => g.names))
  const defaultOf = (id: SettingId) => deps.defaults?.[id] ?? settingRow(id).default

  let stored: ReadonlyMap<SettingId, string> = new Map()
  let problems: string[] = []
  /** Stored, and not as it is used: nobody can read it, or it is out of its range. */
  let broken: ReadonlySet<SettingId> = new Set()
  /** Asked several times in each request, so read once. */
  const meanings = new Map<SettingId, unknown>()
  const listeners = new Set<() => void>()

  const usable = (id: SettingId, written: string): string | null => {
    const r = settingRow(id).type.read(written)
    return 'problem' in r ? null : r.text
  }

  /** What a stored value comes to, and what is wrong with it. null: go by the environment. */
  function settle(id: SettingId, written: string): { text: string | null; problem: string | null } {
    const label = settingWords[id].label
    if (isSecret(id)) {
      if (written === '') return { text: '', problem: null }
      const secret = secrets.read(id)
      if (secret.state === 'set') return { text: secret.value, problem: null }
      return { text: '', problem: text.settings.unreadableSecret(label) }
    }
    const good = usable(id, written)
    if (good !== null) return { text: good, problem: null }
    const { fallback, fallbackTo } = text.settings
    const previous = aina.settings
      .earlier(id)
      .map((v) => usable(id, v))
      .find((v) => v !== null)
    if (previous !== undefined) return { text: previous, problem: fallback(label, fallbackTo.previous) }
    return { text: null, problem: fallback(label, given[id] === undefined ? fallbackTo.default : fallbackTo.env) }
  }

  function load() {
    const next = new Map<SettingId, string>()
    const wrong: string[] = []
    const unusable = new Set<SettingId>()
    for (const [key, written] of aina.settings.stored()) {
      if (!isSettingId(key)) continue
      const { text, problem } = settle(key, written)
      if (text !== null) next.set(key, text)
      if (!problem) continue
      wrong.push(problem)
      unusable.add(key)
    }
    stored = next
    broken = unusable
    problems = wrong
    meanings.clear()
  }
  load()
  let seen = aina.settings.writtenElsewhere()

  /** What it goes back to when nothing is stored. */
  const underneath = (id: SettingId): SettingNow => {
    const env = given[id]
    if (env === undefined) return { text: defaultOf(id), from: 'default', name: null }
    return { text: env, from: 'env', name: names[id] ?? settingRow(id).env[0] ?? null }
  }
  /** What pages stored, over what is there without them. */
  const over = (under: (id: SettingId) => SettingNow) => {
    const now = (id: SettingId): SettingNow => {
      const set = stored.get(id)
      return set === undefined ? under(id) : { text: set, from: 'stored', name: null }
    }
    return {
      underneath: under,
      /** A secret's text is the secret. Only what uses it may ask for it. */
      now,
      /** What it would be after `changes`; null in there: as if nobody had set it. */
      after:
        (changes: ReadonlyMap<SettingId, string | null>): SettingsAfter =>
        (id) => {
          const change = changes.get(id)
          return meaning(id, change === undefined ? now(id).text : (change ?? under(id).text))
        },
    }
  }
  const own = over(underneath)
  const tell = () => {
    for (const l of listeners) l()
  }

  return {
    ...own,
    value<I extends SettingId>(id: I): SettingValue<I> {
      if (!meanings.has(id)) meanings.set(id, meaning(id, own.now(id).text))
      return meanings.get(id) as SettingValue<I>
    },
    /** The same as an admin has to see it: a program's settings are over what that program's environment says. */
    beside: (programs: Beside) =>
      over((id) => {
        const program = programOf(id)
        const said = program && programs[program]
        if (!said) return underneath(id)
        if (said === 'unknown') return { ...underneath(id), from: 'unknown', name: null }
        const text = said.values[id]
        return text === undefined
          ? { text: settingRow(id).default, from: 'default', name: null }
          : { text, from: 'env', name: said.names[id] ?? null }
      }),
    /** The environment variable that keeps it from going back, because it cannot be read. */
    unreadable: (id: SettingId): string | null => read.problems.find((p) => p.id === id)?.name ?? null,
    /** Also when what is stored cannot be used: it can be taken away all the same. */
    isSet: (id: SettingId): boolean => stored.has(id) || broken.has(id),
    /** What is stored for it is not what is used. Of a secret: the master key no longer opens it. */
    isBroken: (id: SettingId): boolean => broken.has(id),
    /** What pages set of what one of the programs uses. Those have an environment of their own for the rest. */
    storedFor: (by: 'browser' | 'terminal'): SettingTexts =>
      Object.fromEntries([...stored].filter(([id]) => settingRow(id).by.includes(by))),
    /** Environment variables that cannot be read, of settings nothing stored replaces. */
    unreadableEnv: () => read.problems.filter((p) => !stored.has(p.id) && deps.given?.[p.id] === undefined),
    problems: (): readonly string[] => problems,

    /**
     * `null` forgets what was stored. Values are the texts `read` gave. All in one transaction, each with
     * its record, in which `was` says what counted before.
     */
    save(
      changes: ReadonlyMap<SettingId, string | null>,
      by: SettingChanger,
      at: string,
      was: (id: SettingId) => SettingNow = own.now,
    ): void {
      aina.transaction(() => {
        for (const [id, value] of changes) {
          const { text, from } = was(id)
          const before = from === 'unknown' || broken.has(id) ? null : text
          if (value === null) aina.settings.remove(id)
          else aina.settings.save(id, isSecret(id) && value ? kept : value)
          if (!isSecret(id)) {
            const note = { key: id, before, after: value, at }
            aina.settings.note({ ...note, change: value === null ? 'reset' : 'set' }, by)
            continue
          }
          if (value) secrets.save(id, value, at)
          else secrets.remove(id)
          aina.settings.note({ key: id, change: value ? 'replaced' : 'cleared', before: null, after: null, at }, by)
        }
      })
      load()
      tell()
    },

    /** Reads again when a server command changed something. True when it did. */
    follow(): boolean {
      const version = aina.settings.writtenElsewhere()
      if (version === seen) return false
      seen = version
      const before = JSON.stringify([...stored])
      load()
      if (JSON.stringify([...stored]) === before) return false
      tell()
      return true
    },
    onChange(then: () => void): void {
      listeners.add(then)
    },
  }
}
export type ServerSettings = ReturnType<typeof createServerSettings>
