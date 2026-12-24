/** What an app draws by itself, read from its code, and which of @aina/ui's components it uses. */
import { uiEntries } from '../../../server/src/apps/ui-guide'

export type AppFile = { readonly path: string; readonly content: string }
export type Homemade = {
  readonly sign: string
  /** The component for it. `offered`: this checkout has it, so drawing one's own is a mistake. */
  readonly instead: string
  readonly offered: boolean
  readonly at: string
}

/** Signs in the code of something a component is there for. A hint for the judge, who reads the code too. */
const signs: readonly { readonly sign: string; readonly instead: string; readonly look: RegExp }[] = [
  { sign: '原生的 <button>', instead: 'Button', look: /<button\b/ },
  { sign: '原生的 <select>', instead: 'Select', look: /<select\b/ },
  { sign: '原生的 <input>', instead: 'Input', look: /<input\b(?![^>]*type="(?:checkbox|radio|hidden)")/ },
  { sign: '原生的 <table>', instead: 'Table', look: /<table\b/ },
  { sign: '自己寫 <section> 和小標題', instead: 'Section', look: /<section\b/ },
  { sign: '原生的 <dialog>', instead: 'Dialog', look: /<dialog\b/ },
  { sign: '原生的 <progress>', instead: 'Progress', look: /<progress\b/ },
  { sign: '原生的 <details>', instead: 'Collapsible', look: /<details\b/ },
  { sign: '原生的 <img>', instead: 'Image', look: /<img\b/ },
  // A button that turns primary while it is the chosen one.
  {
    sign: '用 Button 的 variant 表示選中',
    instead: 'FilterBar',
    look: /<Button\b[^>]*?variant=\{[^}]*(?:===|includes\()/,
  },
  { sign: '自己標 aria-pressed', instead: 'FilterBar', look: /aria-pressed/ },
  { sign: '自己做橫向捲動', instead: 'FilterBar', look: /overflow-?x:\s*['"]?(?:auto|scroll)/i },
  { sign: '自己做左右滑的停靠點', instead: 'Carousel', look: /scroll-?snap/i },
  { sign: '自己裁切圖片', instead: 'Image', look: /object-?fit:\s*['"]?cover/i },
  { sign: '自己畫圓形頭貼', instead: 'Avatar', look: /border-?radius:\s*['"]?50%/i },
  { sign: '自己排星星', instead: 'Rating', look: /[★☆]|<Star\b/ },
  { sign: '自己做灰塊', instead: 'Loading', look: /skeleton|shimmer/i },
  { sign: '自己做加減按鈕', instead: 'NumberStepper', look: /<Minus\b|>\s*[-−－]\s*<\// },
  { sign: '兩個分開的日期', instead: 'DateRangeInput', look: /<DateInput\b[\s\S]{0,900}<DateInput\b/ },
  {
    sign: '「載入更多」的按鈕',
    instead: 'LoadMore',
    look: /載入更多|顯示更多|看更多|(?:load|show) more|もっと見る|さらに表示/i,
  },
]

export function readApp(files: readonly AppFile[]) {
  const code = files.filter((f) => /\.(tsx?|jsx?|css)$/.test(f.path))
  const all = code.map((f) => f.content).join('\n')
  const names = uiEntries().map((e) => e.name)
  const homemade = signs.flatMap(({ sign, instead, look }): Homemade[] => {
    // Something the component itself was used for as well is not drawn anew.
    if (['LoadMore', 'NumberStepper', 'Rating'].includes(instead) && all.includes(`<${instead}`)) return []
    const file = code.find((f) => look.test(f.content))
    if (!file) return []
    const line = file.content.slice(0, file.content.search(look)).split('\n').length
    return [{ sign, instead, offered: names.includes(instead), at: `${file.path}:${line}` }]
  })
  return {
    used: names.filter((n) => new RegExp(`<${n}\\b|\\b${n}\\(`).test(all)),
    homemade,
    lines: all.split('\n').length,
  }
}
export const offers = (part: string) => uiEntries().some((e) => e.name === part)
