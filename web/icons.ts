import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { drawingsIn } from '../server/src/core/solar-drawings'

const drawings = () => drawingsIn(readFileSync(new URL('../ui/src/solar.svg', import.meta.url), 'utf8'))

/** Names written where the icon is: name="map", or what name={open ? 'eye' : 'eye-closed'} chooses between. */
function namesIn(source: string): string[] {
  return [...source.matchAll(/<AinaIcon\b[^>]*?\sname=(?:"([^"]*)"|\{([^}]*)\})/g)].flatMap(([, plain, code = '']) =>
    plain === undefined ? [...code.matchAll(/[?:]\s*'([^']*)'/g)].map((m) => m[1] ?? '') : [plain],
  )
}

/**
 * `<AinaIcon name="…">` in Aina's own screens: each file brings the drawings it names, so they are fetched with
 * the screen that shows them and not all when Aina opens. An app's build does it for the app as a whole
 * (server/src/apps/icons.ts).
 */
export function icons(root: string): Plugin {
  const known = drawings()
  const store = JSON.stringify(new URL('../ui/src/solar.ts', import.meta.url).pathname)
  return {
    name: 'aina-icons',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('/ui/src/solar.ts')) return null
      return `/*! Solar Icons 2.8.0 (bold) by 480 Design, https://solar-icons.dev, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Changed: coordinates rounded to two decimals. */
export const solar = {}`
    },
    transform(source, id) {
      if (!id.startsWith(root) || !id.endsWith('.tsx')) return null
      const chosen = Object.fromEntries(
        namesIn(source).map((name) => {
          const drawing = known.get(name)
          if (!drawing) return this.error(`there is no icon named "${name}" in ui/src/solar.svg`)
          return [name, drawing]
        }),
      )
      if (!Object.keys(chosen).length) return null
      // On the first line, so that the others keep their numbers.
      return `import { solar as drawnIcons } from ${store}; Object.assign(drawnIcons, ${JSON.stringify(chosen)}); ${source}`
    },
  }
}
