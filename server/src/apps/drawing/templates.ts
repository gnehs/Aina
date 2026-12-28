/** The covers Aina draws by itself, as the HTML takumi reads (docs/decisions/81). Flat, and nothing but words and icons. */
import { type CoverTemplate, coverInks, type Hues } from '../../core/covers'

export type Worded = {
  readonly title: string
  readonly line: string
  readonly points: readonly string[]
}
export type Drawn = Worded & {
  readonly template: CoverTemplate
  readonly hues: Hues
  /** The address of the app's icon in one colour. */
  readonly icon: (color: string) => string
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const segmenter = new Intl.Segmenter('zh-Hant', { granularity: 'word' })
/** Lines break between words, also where a language writes none, and never before a comma or after a bracket. */
const words = (s: string) =>
  [...segmenter.segment(s)].reduce((line, { segment }) => {
    const whole = line === '' || /^[\p{Pe}\p{Pf}\p{Po}\s]/u.test(segment) || /[\p{Ps}\p{Pi}]$/u.test(line)
    return `${line}${whole ? '' : '\u200b'}${esc(segment)}`
  }, '')

/** About how many times its own size a text is wide. */
const widthOf = (s: string) => [...s].reduce((sum, c) => sum + (/^[^\u3000-\uffff]$/.test(c) ? 0.58 : 1), 0)
/** The largest size at which it takes no more than so many lines. */
const sizeFor = (s: string, room: number, lines: number, sizes: readonly [number, ...number[]]) => {
  const width = widthOf(s)
  // A line is never full to its end when words stay whole.
  const share = lines === 1 ? 0.96 : 0.86
  return sizes.find((size) => width * size <= room * lines * share) ?? sizes.at(-1)
}
const block = (style: string, inside: string) => `<div style="${style}">${inside}</div>`
const text = (style: string, s: string) =>
  s && block(`position:relative;word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance;${style}`, words(s))
const icon = (src: string, side: number, style = '') =>
  `<img src="${src}" style="width:${side}px;height:${side}px;${style}">`

const page = 'box-sizing:border-box;width:1200px;height:630px;display:flex;overflow:hidden;'

const templates: Readonly<Record<CoverTemplate, (c: Drawn) => string>> = {
  plain({ title, line, hues, icon: at }) {
    const badge = `display:flex;width:136px;height:136px;border-radius:32px;background:${hues.main};align-items:center;justify-content:center`
    const size = sizeFor(title, 1032, 1, [104, 92, 80]) ?? 0
    return block(
      `${page}flex-direction:column;justify-content:space-between;padding:76px 84px 72px;background:${hues.pale};color:${coverInks.ink}`,
      block(badge, icon(at('#ffffff'), 80)) +
        block(
          'display:flex;flex-direction:column;gap:20px',
          text(
            `font-size:${widthOf(title) * size > 1032 ? 68 : size}px;font-weight:700;line-height:1.2;line-clamp:2`,
            title,
          ) + text(`font-size:38px;line-height:1.45;line-clamp:2;color:${coverInks.muted}`, line),
        ),
    )
  },
  bold({ title, line, hues, icon: at }) {
    const size = sizeFor(title, 860, 2, [120, 104, 88, 76, 64, 56])
    return block(
      `${page}position:relative;flex-direction:column;justify-content:flex-end;gap:20px;padding:72px 84px;background:${hues.deep};color:#ffffff`,
      icon(at(hues.main), 560, 'position:absolute;right:-100px;top:-120px') +
        text(`font-size:${size}px;font-weight:800;line-height:1.16;line-clamp:3;max-width:900px`, title) +
        text(`font-size:38px;line-height:1.45;line-clamp:2;max-width:860px;color:${hues.pale}`, line),
    )
  },
  points({ title, line, points, hues, icon: at }) {
    const size = sizeFor(title, 480, 2, [84, 72, 62, 54, 48])
    const dot = block(`flex:none;width:16px;height:16px;border-radius:8px;background:${hues.main}`, '')
    // Four of two lines each still leave room above and below.
    const inside = points.length > 3 ? 16 : 26
    const row = (p: string) =>
      block(
        `display:flex;align-items:center;gap:24px;background:#ffffff;border-radius:22px;padding:${inside}px 32px;font-size:34px;font-weight:500;line-height:1.35`,
        dot + text('line-clamp:2', p),
      )
    return block(
      `${page}background:${hues.pale};color:${coverInks.ink}`,
      block(
        'box-sizing:border-box;width:600px;padding:0 36px 0 84px;display:flex;flex-direction:column;justify-content:center',
        icon(at(hues.main), 104, 'margin-left:-8px') +
          text(`margin-top:28px;font-size:${size}px;font-weight:700;line-height:1.2;line-clamp:3`, title) +
          text(`margin-top:18px;font-size:32px;line-height:1.45;line-clamp:3;color:${coverInks.muted}`, line),
      ) +
        block(
          'box-sizing:border-box;width:600px;display:flex;flex-direction:column;justify-content:center;gap:20px;padding:0 84px 0 20px',
          points.map(row).join(''),
        ),
    )
  },
}
export const pageOf = (c: Drawn) => templates[c.template](c)
