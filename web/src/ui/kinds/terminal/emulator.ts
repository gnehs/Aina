/**
 * The terminal emulator, xterm.js, and everything that is particular to it. The rest of the app knows only
 * `Emulator`, so another one can take its place here. See docs/decisions/16-terminal.md for what was compared.
 */
import { noAutofill } from '@aina/ui/no-autofill'
import '@xterm/xterm/css/xterm.css'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { type ITheme, Terminal } from '@xterm/xterm'
import { pasted } from './input'

export type Emulator = {
  /** Empties it, for output that starts from the beginning. */
  clear(): void
  /**
   * `old`: output from before this screen was there. Programs ask the terminal things in their output, and
   * those questions have had their answer; another one now would land in whatever runs by now.
   */
  write(output: Uint8Array | string, old: boolean, drawn?: () => void): void
  readonly size: { readonly cols: number; readonly rows: number }
  setDark(dark: boolean): void
  /** Whether what the person types goes anywhere. */
  setTyping(typing: boolean): void
  /** Puts the output where a screen reader finds it. Off by default: it costs memory and some speed. */
  setReadable(on: boolean): void
  focus(): void
  /** Moves what is shown by this many pixels, as a finger does. */
  scroll(px: number): void
  allText(): string
  close(): void
}

/** The app's own paper and ink, with colours that can be read on each. */
const light: ITheme = {
  ...{ background: '#ffffff', foreground: '#161c1a', cursor: '#161c1a', cursorAccent: '#ffffff' },
  ...{ selectionBackground: '#cbe3d5', black: '#161c1a', red: '#b3352d', green: '#2f7d45', yellow: '#8a5a00' },
  ...{ blue: '#2f63bd', magenta: '#9a3a86', cyan: '#12707a', white: '#4c5754', brightBlack: '#4c5754' },
  ...{ brightRed: '#c8423a', brightGreen: '#2f8a4c', brightYellow: '#96640a', brightBlue: '#2f6bd0' },
  ...{ brightMagenta: '#b0447a', brightCyan: '#14808a', brightWhite: '#161c1a' },
  ...{ scrollbarSliderBackground: '#d0d6d3', scrollbarSliderHoverBackground: '#a9b3b0' },
  ...{ scrollbarSliderActiveBackground: '#727e7a' },
}
const dark: ITheme = {
  ...{ background: '#101312', foreground: '#e6ebe9', cursor: '#e6ebe9', cursorAccent: '#101312' },
  ...{ selectionBackground: '#2c4a39', black: '#3b4441', red: '#f07a70', green: '#6cc78c', yellow: '#e9b45a' },
  ...{ blue: '#78a8f2', magenta: '#ee93bd', cyan: '#5fc4cd', white: '#b7c2be', brightBlack: '#a5b0ac' },
  ...{ brightRed: '#f59a92', brightGreen: '#8cd8a6', brightYellow: '#f1c87f', brightBlue: '#9dbff6' },
  ...{ brightMagenta: '#f4b3d0', brightCyan: '#86d5dc', brightWhite: '#ffffff' },
  ...{ scrollbarSliderBackground: '#3b4441', scrollbarSliderHoverBackground: '#505b57' },
  ...{ scrollbarSliderActiveBackground: '#6b7773' },
}
/** What xterm.js keeps free for its scrollbar. */
const scrollbarPx = 14

/**
 * xterm.js writes its colours into `<style>` elements and `style` attributes, which the page's CSP
 * (`style-src 'self'`) blocks. A constructed style sheet and the `style` property say the same and are
 * allowed. (Its `documentOverride` option would be the place for this, but the scrollbar and the cells are
 * made with the page's own document whatever it is given.)
 *
 * This one stays for the rest of the visit: cells are made at any time.
 */
const setAttribute = Element.prototype.setAttribute
HTMLElement.prototype.setAttribute = function (name, value) {
  if (name === 'style') this.style.cssText = value
  else setAttribute.call(this, name, value)
}

/** The `<style>` elements all come while it opens. An inert `<template>` stands in for each. */
function withOwnStyles(open: () => void): () => void {
  const sheets: CSSStyleSheet[] = []
  const make = document.createElement.bind(document)
  function createElement(tag: string, options?: ElementCreationOptions) {
    if (tag !== 'style') return make(tag, options)
    const sheet = new CSSStyleSheet()
    sheets.push(sheet)
    return Object.defineProperty(make('template'), 'textContent', {
      set: (css: string) => sheet.replaceSync(css),
      get: () => '',
    })
  }
  Object.defineProperty(document, 'createElement', { configurable: true, value: createElement })
  try {
    open()
  } finally {
    // The document's own method is on its prototype.
    Reflect.deleteProperty(document, 'createElement')
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, ...sheets]
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !sheets.includes(s))
  }
}

export function openEmulator(
  el: HTMLElement,
  on: {
    /** A command's output has bare line ends; a shell's comes through a terminal and has none. */
    readonly bareLines: boolean
    readonly label: string
    readonly dark: boolean
    readonly typed: (data: string) => void
    readonly resized: (cols: number, rows: number) => void
    /** The person asked, with the keyboard, to be let out. */
    readonly leave: (to: 'after' | 'before') => void
    /** Output can carry links under any words. The person sees the address first. */
    readonly mayOpen: (address: string) => boolean
  },
): Emulator {
  const xterm = new Terminal({
    // For `unicode`, below.
    allowProposedApi: true,
    convertEol: on.bareLines,
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono'),
    fontSize: 13,
    lineHeight: 1.25,
    minimumContrastRatio: 4.5,
    scrollback: 20_000,
    theme: on.dark ? dark : light,
    linkHandler: {
      activate(_, address) {
        if (on.mayOpen(address)) window.open(address, '_blank', 'noopener,noreferrer')
      },
    },
  })
  // Without it an emoji is one column wide here and two in every program.
  xterm.loadAddon(new Unicode11Addon())
  xterm.unicode.activeVersion = '11'
  const dropStyles = withOwnStyles(() => xterm.open(el))
  xterm.textarea?.setAttribute('aria-label', on.label)
  for (const [name, value] of Object.entries(noAutofill)) xterm.textarea?.setAttribute(name, value)
  let typing = false
  xterm.attachCustomKeyEventHandler((e) => {
    // Ctrl+\ is the terminal's here (SIGQUIT), also where nothing can be typed: the sidebar leaves it alone.
    if (e.ctrlKey && !e.metaKey && e.code === 'Backslash') e.preventDefault()
    // A shell needs its Tab. Where nothing can be typed it goes on to the next thing, as everywhere.
    if (e.key === 'Tab') return typing
    if (e.key !== 'F6') return true
    if (e.type === 'keydown') on.leave(e.shiftKey ? 'before' : 'after')
    e.preventDefault()
    return false
  })
  // Before xterm.js, which would send what is in the clipboard as it is.
  el.addEventListener(
    'paste',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (typing) xterm.paste(pasted(e.clipboardData?.getData('text/plain') ?? ''))
    },
    { capture: true },
  )

  /** Pieces of old output on their way to the screen, and what was said since the last one began. */
  let replaying = 0
  let said: string[] = []
  xterm.onData((data) => {
    if (!replaying) return on.typed(data)
    // The emulator answers while it reads a piece, in one go with telling that it is done with it. What a
    // person types comes in a turn of its own, which is over before the next piece is read.
    if (!said.length) {
      queueMicrotask(() => {
        for (const typed of said.splice(0)) on.typed(typed)
      })
    }
    said.push(data)
  })
  xterm.onResize(({ cols, rows }) => on.resized(cols, rows))

  const screen = el.querySelector('.xterm-screen')
  const fit = () => {
    if (!screen || el.clientWidth === 0) return
    const style = getComputedStyle(el)
    const inner = (side: number, a: string, b: string) => side - Number.parseFloat(a) - Number.parseFloat(b)
    const width = inner(el.clientWidth, style.paddingLeft, style.paddingRight) - scrollbarPx
    const height = inner(el.clientHeight, style.paddingTop, style.paddingBottom)
    const cell = screen.getBoundingClientRect()
    const cols = Math.floor(width / (cell.width / xterm.cols))
    const rows = Math.floor(height / (cell.height / xterm.rows))
    if (cols >= 10 && rows >= 4) xterm.resize(Math.min(cols, 500), Math.min(rows, 300))
  }
  fit()
  const watched = new ResizeObserver(fit)
  watched.observe(el)

  let rest = 0
  return {
    clear: () => xterm.reset(),
    write(output, old, drawn) {
      if (old) replaying++
      xterm.write(output, () => {
        if (old) {
          replaying--
          said = []
        }
        drawn?.()
      })
    },
    get size() {
      return { cols: xterm.cols, rows: xterm.rows }
    },
    setDark(on) {
      xterm.options.theme = on ? dark : light
    },
    setTyping(on) {
      typing = on
      xterm.options.disableStdin = !typing
      xterm.options.cursorInactiveStyle = typing ? 'outline' : 'none'
    },
    setReadable(on) {
      xterm.options.screenReaderMode = on
    },
    focus: () => xterm.focus(),
    scroll(px) {
      const lines = px / ((screen?.clientHeight ?? 0) / xterm.rows || 16) + rest
      rest = lines - Math.trunc(lines)
      if (Math.trunc(lines)) xterm.scrollLines(Math.trunc(lines))
    },
    allText() {
      const { active } = xterm.buffer
      let all = ''
      for (let i = 0; i < active.length; i++) {
        const line = active.getLine(i)
        all += `${line?.isWrapped || i === 0 ? '' : '\n'}${line?.translateToString(!active.getLine(i + 1)?.isWrapped) ?? ''}`
      }
      return all.trimEnd()
    },
    close() {
      watched.disconnect()
      xterm.dispose()
      dropStyles()
    },
  }
}
