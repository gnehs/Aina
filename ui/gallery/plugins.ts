import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { drawingsIn } from '../../server/src/core/solar-drawings'

/** Every drawing, where an app would have the few it names (server/src/apps/icons.ts). */
export const solar: Plugin = {
  name: 'aina-solar',
  enforce: 'pre',
  load(id) {
    if (!id.endsWith('/ui/src/solar.ts')) return null
    const svg = readFileSync(new URL('../src/solar.svg', import.meta.url), 'utf8')
    return `export const solar = ${JSON.stringify(Object.fromEntries(drawingsIn(svg)))}`
  },
}

/**
 * Lets a page show how a thing looks while it is hovered, pressed or focused, all at once: every rule for
 * one of them also holds under data-see="hover" and the like. Only here; the components know nothing of it.
 */
export const see: Plugin = {
  name: 'aina-see',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0]?.endsWith('.css')) return null
    return code.replace(/:(hover|active|focus-visible)(?![\w-])/g, ':is(:$1, [data-see~="$1"])')
  },
}
