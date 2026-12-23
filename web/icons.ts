import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
 * `<AinaIcon name="…">` in Aina's own screens: puts the drawings they name in the page, not all 1.9 MB. An app's
 * build does the same for the app (server/src/apps/icons.ts). While developing every one of them is there.
 */
export function icons(root: string): Plugin {
  let all = false
  return {
    name: 'aina-icons',
    enforce: 'pre',
    configResolved: (config) => {
      all = config.command === 'serve'
    },
    load(id) {
      if (!id.endsWith('/ui/src/solar.ts')) return null
      const known = drawings()
      if (all) return `export const solar = ${JSON.stringify(Object.fromEntries(known))}`
      const chosen: Record<string, string> = {}
      for (const file of globSync('**/*.tsx', { cwd: root }).toSorted())
        for (const name of namesIn(readFileSync(join(root, file), 'utf8'))) {
          const drawing = known.get(name)
          if (!drawing) this.error(`${file}: there is no icon named "${name}" in ui/src/solar.svg`)
          chosen[name] = drawing
        }
      return `/*! Solar Icons 2.8.0 (bold) by 480 Design, https://solar-icons.dev, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Changed: coordinates rounded to two decimals. */
export const solar = ${JSON.stringify(chosen)}`
    },
  }
}
