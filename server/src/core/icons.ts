import { iconWords } from './icon-words'
import solar from './solar-icons.json'

/** Written by web/scripts/solar-icons.ts: category, then icon name, then the words it is also known by. */
const set: Readonly<Record<string, Readonly<Record<string, string>>>> = solar

type Icon = { readonly name: string; readonly category: string; readonly tags: readonly string[] }

export const icons: readonly Icon[] = Object.entries(set).flatMap(([category, named]) =>
  Object.entries(named).map(([name, tags]) => ({ name, category, tags: tags.toLowerCase().split(' ') })),
)
const names: ReadonlySet<string> = new Set(icons.map((i) => i.name))
export const isIcon = (name: string): boolean => names.has(name)

/** How well one English word fits an icon, 0 best; null when it does not. */
function fit(icon: Icon, word: string): number | null {
  if (icon.name === word) return 0
  const parts = icon.name.split('-')
  if (parts[0] === word) return 1
  if (parts.includes(word) || (word.includes('-') && icon.name.includes(word))) return 2
  if (parts.some((p) => p.startsWith(word))) return 3
  if (icon.tags.includes(word)) return 4
  if (icon.category === word) return 5
  return icon.tags.some((t) => t.startsWith(word)) ? 6 : null
}

/** A Chinese or Japanese word stands for any of its English ones; an earlier one in the list fits better. */
function meaningsOf(word: string): readonly string[] {
  if (/^[\x20-\x7e]*$/.test(word)) return [word]
  const exact = iconWords.filter((w) => w.said.includes(word))
  const near = exact.length ? exact : iconWords.filter((w) => w.said.some((s) => s.includes(word) || word.includes(s)))
  return [...new Set(near.flatMap((w) => w.means))]
}

/** The icons that match every word of a query, in any of Aina's languages, best first. */
export function searchIcons(query: string): readonly Icon[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).map(meaningsOf)
  if (!words.length) return []
  return icons
    .flatMap((icon) => {
      let total = 0
      for (const meanings of words) {
        const fits = meanings.flatMap((m, i) => {
          const f = fit(icon, m)
          return f === null ? [] : [f * 10 + i]
        })
        if (!fits.length) return []
        total += Math.min(...fits)
      }
      return [{ icon, total: total + icon.name.length / 100 }]
    })
    .toSorted((a, b) => a.total - b.total)
    .map((r) => r.icon)
}

/** Names close to one that is not in the set, for a caller that cannot see the icons. */
export function similarIcons(name: string): string[] {
  const whole = searchIcons(name.replaceAll(/[-_]/g, ' '))
  const found = whole.length ? whole : name.split(/[-_\s]+/).flatMap((part) => searchIcons(part).slice(0, 4))
  return [...new Set(found.map((i) => i.name))].slice(0, 8)
}
