import type { Language } from './languages'
import { choiceName, settingWords, startupWords } from './setting-words'
import { type SettingPage, serverSettings, settingIds, settingRow, startupSettings } from './settings'
import { inLanguage } from './speaking'
import { text } from './text'

const { docs, pages, units, switches, applies } = text.settings
const names = (env: readonly string[]) => text.joins.list(env.map((name) => `\`${name}\``))
const cell = (words: string) => words.replaceAll('|', '\\|') || docs.none
const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [head, head.map(() => '---'), ...rows.map((r) => r.map(cell))].map((r) => `| ${r.join(' | ')} |`).join('\n')

function range(id: (typeof settingIds)[number]): string {
  const { type } = settingRow(id)
  if (type.kind === 'number') return `${type.min}–${type.max} ${units[type.unit]}`
  if (type.kind === 'switch') return text.joins.list([switches.on, switches.off])
  if (type.kind === 'choice') return text.joins.list(type.options.map(choiceName))
  return '—'
}
function standard(id: (typeof settingIds)[number]): string {
  const { type, default: value } = settingRow(id)
  if (type.kind === 'switch') return value === 'on' ? switches.on : switches.off
  if (type.kind === 'choice') return choiceName(value)
  return value
}

/** The list of settings in the guide's install.md, in the current language. */
function renderSettingsDoc(): string {
  const onPage = (page: SettingPage) =>
    settingIds
      .filter((id) => serverSettings[id].page === page)
      .map((id) => [
        settingWords[id].label,
        standard(id),
        range(id),
        applies[settingRow(id).applies],
        names(settingRow(id).env),
      ])
  return [
    ...(Object.keys(pages) as SettingPage[]).map((page) => `**${pages[page]}**\n\n${table(docs.head, onPage(page))}`),
    `**${docs.startup}**\n\n${table(
      docs.startupHead,
      Object.entries(startupSettings).flatMap(([id, { env, shown }]) => {
        const { label, why } = startupWords[id as keyof typeof startupWords]
        return shown ? [[names(env), label, why]] : []
      }),
    )}`,
  ].join('\n\n')
}

const [begin, end] = ['<!-- settings:doc -->', '<!-- /settings:doc -->']
/** The same document with the list between the marks made anew, which `bun run --cwd server settings:doc` does. */
export function withSettingsDoc(guide: string, language: Language): string {
  const [from, to] = [guide.indexOf(begin), guide.indexOf(end)]
  if (from < 0 || to < from) throw new Error(`the guide has no ${begin} … ${end}`)
  return `${guide.slice(0, from + begin.length)}\n\n${inLanguage(language, renderSettingsDoc)}\n\n${guide.slice(to)}`
}
