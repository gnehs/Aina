import { readFileSync } from 'node:fs'
import {
  givenBy,
  isSettingId,
  meaning,
  type SettingId,
  type SettingTexts,
  type SettingValue,
  settingRow,
  settingWords,
} from '../core/settings'
import { text } from '../core/text'
import type { AinaDb } from './aina-db'
import type { ServerSecrets } from './server-secrets'
import type { SettingChanger } from './settings'

export type SettingFrom = 'stored' | 'env' | 'default'
export type SettingNow = { readonly text: string; readonly from: SettingFrom }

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
  const elsewhere = { ...givenBy(deps.env, 'browser').values, ...givenBy(deps.env, 'terminal').values }
  const given: SettingTexts = { ...elsewhere, ...read.values, ...deps.given }
  const defaultOf = (id: SettingId) => deps.defaults?.[id] ?? settingRow(id).default

  let stored: ReadonlyMap<SettingId, string> = new Map()
  let problems: string[] = []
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
    for (const [key, written] of aina.settings.stored()) {
      if (!isSettingId(key)) continue
      const { text, problem } = settle(key, written)
      if (text !== null) next.set(key, text)
      if (problem) wrong.push(problem)
    }
    stored = next
    problems = wrong
    meanings.clear()
  }
  load()
  let seen = aina.settings.writtenElsewhere()

  /** What it goes back to when nothing is stored. */
  const underneath = (id: SettingId): SettingNow => {
    const env = given[id]
    return env === undefined ? { text: defaultOf(id), from: 'default' } : { text: env, from: 'env' }
  }
  const nowOf = (id: SettingId): SettingNow => {
    const set = stored.get(id)
    return set === undefined ? underneath(id) : { text: set, from: 'stored' }
  }
  const tell = () => {
    for (const l of listeners) l()
  }

  return {
    /** A secret's text is the secret. Only what uses it may ask for it. */
    now: nowOf,
    value<I extends SettingId>(id: I): SettingValue<I> {
      if (!meanings.has(id)) meanings.set(id, meaning(id, nowOf(id).text))
      return meanings.get(id) as SettingValue<I>
    },
    /** What it would be after `changes`; null in there: as if nobody had set it. */
    after:
      (changes: ReadonlyMap<SettingId, string | null>) =>
      <I extends SettingId>(id: I): SettingValue<I> => {
        const change = changes.get(id)
        return meaning(id, change === undefined ? nowOf(id).text : (change ?? underneath(id).text))
      },
    underneath,
    /** The environment variable that keeps it from going back, because it cannot be read. */
    unreadable: (id: SettingId): string | null => read.problems.find((p) => p.id === id)?.name ?? null,
    isSet: (id: SettingId): boolean => stored.has(id),
    /** What pages set of what one of the programs uses. Those have an environment of their own for the rest. */
    storedFor: (by: 'browser' | 'terminal'): SettingTexts =>
      Object.fromEntries([...stored].filter(([id]) => settingRow(id).by.includes(by))),
    /** Environment variables that cannot be read, of settings nothing stored replaces. */
    unreadableEnv: () => read.problems.filter((p) => !stored.has(p.id) && deps.given?.[p.id] === undefined),
    problems: (): readonly string[] => problems,

    /** `null` forgets what was stored. Values are the texts `read` gave. All in one transaction, each with its record. */
    save(changes: ReadonlyMap<SettingId, string | null>, by: SettingChanger, at: string): void {
      aina.transaction(() => {
        for (const [id, value] of changes) {
          const before = nowOf(id)
          if (value === null) aina.settings.remove(id)
          else aina.settings.save(id, isSecret(id) && value ? kept : value)
          if (!isSecret(id)) {
            const note = { key: id, before: before.text, after: value, at }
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
