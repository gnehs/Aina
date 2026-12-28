import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { coverColorNames } from '../../server/src/core/covers'

/**
 * The colours an app may have (color.css) keep their words readable, in light and in dark: worked out from the
 * style sheet itself, so a colour cannot be changed without being held to it.
 */
type Lab = readonly [l: number, a: number, b: number]
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** What a rule with exactly this selector declares. */
function declared(css: string, selector: string): Record<string, string> {
  const from = css.indexOf(`${selector} {`)
  if (from < 0) throw new Error(`no rule for ${selector}`)
  const body = css.slice(css.indexOf('{', from) + 1, css.indexOf('}', from))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', m[2]?.trim() ?? '']))
}

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
function fromHex(hex: string): Lab {
  const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1)
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => linear(Number.parseInt(full.slice(i, i + 2), 16) / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
function luminance([L, a, b]: Lab): number {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const shown = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => Math.min(1, Math.max(0, v)))
  return 0.2126 * (shown[0] ?? 0) + 0.7152 * (shown[1] ?? 0) + 0.0722 * (shown[2] ?? 0)
}

/** Splits at the commas that are not inside brackets. */
function parts(list: string): string[] {
  const out = ['']
  let depth = 0
  for (const c of list) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (c === ',' && !depth) out.push('')
    else out[out.length - 1] += c
  }
  return out.map((p) => p.trim())
}

function color(value: string, vars: Record<string, string>, scheme: 'light' | 'dark'): Lab {
  const of = (v: string) => color(v, vars, scheme)
  if (value.startsWith('#')) return fromHex(value)
  const [, name = '', inside = ''] = /^([\w-]+)\(([\s\S]*)\)$/.exec(value) ?? []
  if (name === 'var') return of(vars[inside] ?? `no ${inside}`)
  if (name === 'light-dark') return of(parts(inside)[scheme === 'light' ? 0 : 1] ?? '')
  if (name === 'oklch') {
    const [l = 0, c = 0, h = 0] = inside.split(/\s+/).map(Number)
    return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]
  }
  if (name === 'color-mix') {
    const [, first = '', second = ''] = parts(inside)
    const [, a = '', share = ''] = /^([\s\S]*)\s(\d+)%$/.exec(first) ?? []
    const [x, y, w] = [of(a), of(second), Number(share) / 100]
    return [x[0] * w + y[0] * (1 - w), x[1] * w + y[1] * (1 - w), x[2] * w + y[2] * (1 - w)]
  }
  throw new Error(`cannot read ${value}`)
}

const css = read('./color.css')
const coloured = '&'
const always = { ...declared(read('./tokens.css'), ':root'), ...declared(css, `${coloured}[data-aina-color]`) }

test('color.css has the colours a cover may have, and no others', () => {
  const named = [...css.matchAll(/^\s*&\[data-aina-color="(\w+)"\] \{/gm)].map((m) => m[1] ?? '')
  expect([...new Set(named)].sort()).toEqual([...coverColorNames].sort())
})

test.each(coverColorNames.flatMap((name) => [[name, 'light'] as const, [name, 'dark'] as const]))(
  'words can be read in %s, %s',
  (name, scheme) => {
    const vars = { ...always, ...declared(css, `${coloured}[data-aina-color="${name}"]`) }
    const apart = (a: string, b: string) => {
      const [x = 0, y = 0] = [a, b].map((v) => luminance(color(v, vars, scheme))).sort((m, n) => n - m)
      return (x + 0.05) / (y + 0.05)
    }
    const paper = 'var(--aina-paper)'
    // As FilterBar.css has it, and color.css for yellow.
    const picked =
      name === 'amber'
        ? `light-dark(color-mix(in oklab, var(--aina-field) 30%, #ffffff), color-mix(in oklab, var(--aina-field) 16%, ${paper}))`
        : `color-mix(in oklab, var(--aina-accent) 13%, ${paper})`
    const main =
      name === 'gray'
        ? 'light-dark(var(--aina-field), oklch(0.43 0.016 180))'
        : 'light-dark(var(--aina-field), color-mix(in oklab, var(--aina-field) 90%, #000))'
    const wanted: [what: string, words: string, on: string, least: number][] = [
      ['the words on a primary button', 'var(--aina-accent-ink)', 'var(--aina-accent)', 4.5],
      ['a button or a bar on the page', 'var(--aina-accent)', paper, 3],
      ['a thin line, an icon or a word', 'var(--aina-mark)', paper, 4.5],
      ['what is wrong', 'var(--aina-danger)', paper, 4.5],
      ['what went well', 'var(--aina-success)', paper, 4.5],
      ['small words on a tint', 'var(--aina-ink-muted)', 'var(--aina-tint)', 4.5],
      ['the words of a poster', 'var(--aina-field-ink)', 'var(--aina-field)', 4.5],
      ['the button of a poster', 'var(--aina-field-button-ink)', 'var(--aina-field-button)', 4.5],
      ['the words over a poster’s drawing', 'var(--aina-field-ink)', 'var(--aina-field-low)', 4.5],
      ['small words on the ground of a page', 'var(--aina-ink-muted)', 'var(--aina-paper-side)', 4.5],
      // As look.css has the block of the one thing a screen is about.
      [
        'small words on the main block',
        `light-dark(var(--aina-field-ink), color-mix(in oklab, var(--aina-field-ink) 90%, ${main}))`,
        main,
        4.5,
      ],
      ['a filter that is picked', 'color-mix(in oklab, var(--aina-mark) 82%, var(--aina-ink))', picked, 4.5],
    ]
    for (const [what, words, on, least] of wanted)
      expect({ what, enough: apart(words, on) >= least, apart: apart(words, on) }).toMatchObject({ what, enough: true })
  },
)

test('a category may have every colour an app may have, and no other', () => {
  const named = read('./types.ts').match(/export type ColorName =([^;]*?)\n\n/)?.[1] ?? ''
  expect([...named.matchAll(/'(\w+)'/g)].map((m) => m[1] ?? '').toSorted()).toEqual([...coverColorNames].toSorted())
})
