/**
 * `bun run --cwd server settings`: the way back in when a setting made on a page keeps everyone out. The
 * running server picks up what this writes within a second.
 */

import { settingWords, startupWords } from '../core/setting-words'
import {
  isSettingId,
  programOf,
  type SettingId,
  settingIds,
  settingRow,
  startupSettings,
  togetherWrong,
} from '../core/settings'
import { text } from '../core/text'
import type { AinaDb } from '../store/aina-db'
import type { Beside, ServerSettings, SettingNow } from '../store/server-settings'
import { endSsoOnly } from './settings'

type Done = { readonly code: 0 | 1 | 2; readonly lines: readonly string[] }
const words = text.settings.command

/** Settings with a switch of their own on the pages: how to forget what was chosen there. */
const others = {
  'login.password': { key: 'password_login', usual: 'on', now: (v: string) => v },
  'login.sso_only': { key: 'sso_only', usual: '', now: (v: string) => (v ? 'on' : 'off') },
} as const
type Other = keyof typeof others
const isOther = (id: string): id is Other => Object.hasOwn(others, id)
const otherIds = Object.keys(others) as Other[]

export function settingsCommand(args: readonly string[], aina: AinaDb, settings: ServerSettings, beside: Beside): Done {
  const [verb, id = '', ...rest] = args
  if (verb === undefined) return { code: 0, lines: everything(aina, settings, beside) }
  if (verb === 'set' && id && rest.length === 1) return set(id, rest[0] ?? '', aina, settings, beside)
  if (verb === 'reset' && id && !rest.length) return reset(id, aina, settings, beside)
  return { code: 2, lines: [words.usage] }
}

const isSecret = (id: SettingId) => settingRow(id).type.kind === 'secret'
/** As it is written, so it can be given back to `set`. */
function writtenAs(id: SettingId, written: string): string {
  return isSecret(id) && written ? text.settings.secretSet : written || text.settings.emptyValue
}
/** Where a value comes from. A program with an environment of its own is not asked: nothing here reaches it. */
function saidBy(id: SettingId, { from }: SettingNow): string {
  const program = programOf(id)
  return from === 'unknown' ? (program ? words.notHere(program) : '') : words.from[from]
}
const line = (id: SettingId, now: SettingNow) => words.saved(id, writtenAs(id, now.text), saidBy(id, now))

function everything(aina: AinaDb, settings: ServerSettings, beside: Beside): string[] {
  const { now: nowOf } = settings.beside(beside)
  const width = Math.max(...settingIds.map((id) => id.length), ...otherIds.map((id) => id.length))
  const row = (id: string, label: string, value: string, from: string) =>
    `  ${id.padEnd(width)}  ${words.row(label, value, from)}`
  return [
    ...settings.problems(),
    ...settingIds.map((id) => row(id, settingWords[id].label, writtenAs(id, nowOf(id).text), saidBy(id, nowOf(id)))),
    '',
    words.others,
    ...otherIds.map((id) => row(id, text.settings.others[id], others[id].now(aina.setting(others[id].key)), '')),
    '',
    words.startup,
    ...Object.entries(startupSettings).flatMap(([id, { env, shown }]) =>
      shown
        ? [`  ${text.joins.labelled(text.joins.list(env), startupWords[id as keyof typeof startupWords].label)}`]
        : [],
    ),
    '',
    words.usage,
  ]
}

function set(id: string, raw: string, aina: AinaDb, settings: ServerSettings, beside: Beside): Done {
  if (isOther(id)) return { code: 1, lines: [words.notOnePlace] }
  if (!isSettingId(id)) return { code: 1, lines: [words.unknown(id)] }
  if (isSecret(id)) return { code: 1, lines: [words.secret] }
  const read = settingRow(id).type.read(raw)
  if ('problem' in read) return { code: 1, lines: [words.wrong(id, read.problem)] }
  const changes = new Map([[id, read.text]])
  const together = togetherWrong(settings.beside(beside).after(changes))[id]
  if (together) return { code: 1, lines: [words.wrong(id, together)] }
  save(changes, aina, settings, beside)
  return { code: 0, lines: [line(id, settings.beside(beside).now(id)), words.soon] }
}

/** One item, a whole page, all of SSO, or everything. */
function reset(what: string, aina: AinaDb, settings: ServerSettings, beside: Beside): Done {
  const covers = (id: string) =>
    what === 'all' || id === what || id.startsWith(`${what}.`) || (isSettingId(id) && settingRow(id).page === what)
  const ids = settingIds.filter(covers)
  // Without the identity service it names, the choice for SSO alone means nothing.
  const own = otherIds.filter((id) => covers(id) || (what === 'sso' && id === 'login.sso_only'))
  if (!ids.length && !own.length) return { code: 1, lines: [words.unknown(what)] }
  const changed = ids.filter((id) => settings.isSet(id))
  const at = new Date().toISOString()
  const switched = own.filter((id) => aina.setting(others[id].key) !== others[id].usual)
  for (const id of switched) {
    const { key, usual, now } = others[id]
    const before = now(aina.setting(key))
    aina.setSetting(key, usual)
    aina.settings.note({ key: id, change: 'reset', before, after: now(usual), at }, null)
  }
  save(new Map(changed.map((id) => [id, null])), aina, settings, beside)
  if (!changed.length && !switched.length) return { code: 0, lines: [words.nothing] }
  return {
    code: 0,
    lines: [
      ...changed.map((id) => line(id, settings.beside(beside).now(id))),
      ...switched.map((id) => `${id} = ${others[id].now(others[id].usual)}`),
      words.soon,
    ],
  }
}

function save(
  changes: ReadonlyMap<SettingId, string | null>,
  aina: AinaDb,
  settings: ServerSettings,
  beside: Beside,
): void {
  const at = new Date().toISOString()
  settings.save(changes, null, at, settings.beside(beside).now)
  endSsoOnly(aina, changes, null, at)
}
