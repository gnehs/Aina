import { settingWords, startupWords } from './setting-words'
import { type SettingPage, serverSettings, settingIds, settingRow, startupSettings } from './settings'
import { text } from './text'

const { docs, pages, units, switches, choices, applies } = text.settings
const names = (env: readonly string[]) => env.map((name) => `\`${name}\``).join('、')
const cell = (words: string) => words.replaceAll('|', '\\|') || docs.none
const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [head, head.map(() => '---'), ...rows.map((r) => r.map(cell))].map((r) => `| ${r.join(' | ')} |`).join('\n')

function range(id: (typeof settingIds)[number]): string {
  const { type } = settingRow(id)
  if (type.kind === 'number') return `${type.min}–${type.max} ${units[type.unit]}`
  if (type.kind === 'switch') return `${switches.on}、${switches.off}`
  if (type.kind === 'choice') return type.options.map((o) => choices[o as keyof typeof choices]).join('、')
  return '—'
}
function standard(id: (typeof settingIds)[number]): string {
  const { type, default: value } = settingRow(id)
  if (type.kind === 'switch') return value === 'on' ? switches.on : switches.off
  if (type.kind === 'choice') return choices[value as keyof typeof choices]
  return value
}

/** The list of settings in docs/guide/install.md: `bun run --cwd server settings:doc` puts it between the marks. */
export function renderSettingsDoc(): string {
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
/** The same document with the list between the marks made anew. */
export function withSettingsDoc(guide: string): string {
  const [from, to] = [guide.indexOf(begin), guide.indexOf(end)]
  if (from < 0 || to < from) throw new Error(`the guide has no ${begin} … ${end}`)
  return `${guide.slice(0, from + begin.length)}\n\n${renderSettingsDoc()}\n\n${guide.slice(to)}`
}
