import type { CSSOptions, Plugin } from 'vite'

type PostcssPlugin = NonNullable<Exclude<CSSOptions['postcss'], string | undefined>['plugins']>[number]

/**
 * What Aina's own screens never show: the looks of an app, which only the server puts on a page
 * (server/src/adapters/pages.ts), the layout of an app's page (Page, Aside and Grid of @aina/ui), and what
 * BlockNote draws for suggested changes, which needs its collaboration module.
 */
const never = /^(:root\[data-aina-look\b|\.aina-(main|aside|grid)\b|(\.dark\.bn-root )?\.bn-suggestion-node\b)/

/** Leaves those rules out of the build. */
const withoutUnused: PostcssPlugin = {
  postcssPlugin: 'aina-without-unused',
  Rule(rule) {
    const kept = rule.selectors.filter((s) => !never.test(s))
    if (!kept.length) rule.remove()
    else if (kept.length < rule.selectors.length) rule.selectors = kept
  },
}

/** The selectors of a built style sheet, one by one. */
function* selectorsOf(css: string) {
  for (const [, list = ''] of css.matchAll(/([^{};]+)\{/g)) {
    if (list.trimStart().startsWith('@')) continue
    let from = 0
    let depth = 0
    for (let i = 0; i <= list.length; i++) {
      if (list[i] === '(') depth++
      else if (list[i] === ')') depth--
      else if (depth === 0 && (i === list.length || list[i] === ',')) {
        yield list.slice(from, i)
        from = i + 1
      }
    }
  }
}

/** By a class, an id, an attribute or a tag, and not only by a state or a position. (`&`: a build that is not minified.) */
const named = (part: string) => /[.#[&]|^[a-z]/i.test(part.trim())

/**
 * Whether it styles whatever is beside or inside something with :has(), without naming it: `.a:has(.b) > *`.
 * One of these on a page and Chromium computes the styles of far more than what was added, each time anything is
 * added anywhere: four fifths of the time spent on styles while a table scrolled.
 */
export function unnamedAfterHas(selector: string) {
  // From the inside out: what is in brackets is not what the rule styles, but for :is() and :where().
  let flat = selector.trim().replace(/\[[^\]]*\]/g, '[]')
  for (let before = ''; before !== flat; ) {
    before = flat
    flat = flat
      .replace(/:has\([^()]*\)/g, ':HAS')
      .replace(/:(?:is|where)\(([^()]*)\)/g, (_, inside: string) => (inside.split(',').every(named) ? '.is' : ''))
      .replace(/:[a-z-]+\([^()]*\)/g, ':other')
  }
  const after = flat.slice(flat.lastIndexOf(':HAS') + 4)
  if (!flat.includes(':HAS') || !/[\s>+~]/.test(after)) return false
  return !named(after.split(/[\s>+~]+/).at(-1) ?? '')
}

const refuseUnnamed: Plugin = {
  name: 'aina-unnamed-after-has',
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== 'asset' || !file.fileName.endsWith('.css')) continue
      for (const selector of selectorsOf(String(file.source)))
        if (unnamedAfterHas(selector))
          this.error(`${file.fileName}: name what this styles, for the reason in web/styles.ts: ${selector}`)
    }
  },
}

export const styles = { postcss: withoutUnused, plugin: refuseUnnamed }
