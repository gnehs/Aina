import '@xterm/xterm/css/xterm.css'
import { type ITheme, Terminal } from '@xterm/xterm'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { text } from '../../../text'
import { useMediaQuery } from '../../hooks'
import type { Command, Screen, TerminalView } from './live'
import { withOwnStyles } from './styles'

const t = text.terminal

/** The app's own paper and ink, with colours that can be read on each. */
const light: ITheme = {
  ...{ background: '#ffffff', foreground: '#2b2a27', cursor: '#2b2a27', cursorAccent: '#ffffff' },
  ...{ selectionBackground: '#cfdef7', black: '#2b2a27', red: '#b3352d', green: '#2f7d45', yellow: '#8a5a00' },
  ...{ blue: '#2f63bd', magenta: '#9a3a86', cyan: '#12707a', white: '#6f6d68', brightBlack: '#6f6d68' },
  ...{ brightRed: '#c8423a', brightGreen: '#2f8a4c', brightYellow: '#96640a', brightBlue: '#2f6bd0' },
  ...{ brightMagenta: '#b0447a', brightCyan: '#14808a', brightWhite: '#2b2a27' },
  ...{ scrollbarSliderBackground: '#cfccc5', scrollbarSliderHoverBackground: '#b5b2ab' },
  ...{ scrollbarSliderActiveBackground: '#97958f' },
}
const dark: ITheme = {
  ...{ background: '#191919', foreground: '#e7e6e2', cursor: '#e7e6e2', cursorAccent: '#191919' },
  ...{ selectionBackground: '#2d4366', black: '#3e3e3e', red: '#f07a70', green: '#6cc78c', yellow: '#e9b45a' },
  ...{ blue: '#78a8f2', magenta: '#ee93bd', cyan: '#5fc4cd', white: '#cfccc5', brightBlack: '#a19f9a' },
  ...{ brightRed: '#f59a92', brightGreen: '#8cd8a6', brightYellow: '#f1c87f', brightBlue: '#9dbff6' },
  ...{ brightMagenta: '#f4b3d0', brightCyan: '#86d5dc', brightWhite: '#ffffff' },
  ...{ scrollbarSliderBackground: '#4a4a4a', scrollbarSliderHoverBackground: '#5e5e5e' },
  ...{ scrollbarSliderActiveBackground: '#7d7b76' },
}
const fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang TC", "Noto Sans TC", monospace'
/** What xterm.js keeps free for its scrollbar. */
const scrollbarPx = 14

/** Keys a phone's keyboard does not have, and what a terminal calls them. */
const keys = [
  { name: 'Esc', send: '\x1b' },
  { name: 'Tab', send: '\t' },
  { name: 'Ctrl+C', send: '\x03' },
  { name: 'Ctrl+D', send: '\x04' },
  { name: t.keys.left, send: '\x1b[D', Icon: ArrowLeft },
  { name: t.keys.up, send: '\x1b[A', Icon: ArrowUp },
  { name: t.keys.down, send: '\x1b[B', Icon: ArrowDown },
  { name: t.keys.right, send: '\x1b[C', Icon: ArrowRight },
] as const

/** One command's output, or a shell to type in. Made anew for each: give it the command's id as its key. */
export function CommandScreen({
  view,
  command,
  onLeave,
}: {
  view: TerminalView
  command: Command
  /** The person asked, with the keyboard, to be let out of the shell. */
  onLeave: () => void
}) {
  const { id } = command
  const typing = command.kind === 'shell' && command.end === null
  const box = useRef<HTMLDivElement>(null)
  const [term, setTerm] = useState<Terminal | null>(null)
  const isDark = useMediaQuery('(prefers-color-scheme: dark)')
  const coarse = useMediaQuery('(pointer: coarse)')
  const leave = useRef(onLeave)
  leave.current = onLeave

  useEffect(() => {
    const el = box.current
    if (!el) return
    const xterm = new Terminal({
      convertEol: command.kind === 'command',
      fontFamily,
      fontSize: 13,
      lineHeight: 1.25,
      minimumContrastRatio: 4.5,
      scrollback: 20_000,
      theme: matchMedia('(prefers-color-scheme: dark)').matches ? dark : light,
      macOptionIsMeta: false,
    })
    const dropStyles = withOwnStyles(() => xterm.open(el))
    if (xterm.textarea) xterm.textarea.setAttribute('aria-label', command.kind === 'shell' ? t.field : t.output)
    xterm.attachCustomKeyEventHandler((e) => {
      if (e.key !== 'F6') return true
      if (e.type === 'keydown') leave.current()
      e.preventDefault()
      return false
    })
    const typed = xterm.onData((data) => view.send({ type: 'input', id, data }))
    const sized = xterm.onResize(({ cols, rows }) => view.send({ type: 'resize', id, cols, rows }))

    const fit = () => {
      const screen = el.querySelector('.xterm-screen')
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
    const resized = new ResizeObserver(fit)
    resized.observe(el)

    const screen: Screen = {
      begin: () => xterm.reset(),
      write(bytes, gap, done) {
        if (gap) xterm.write(`\r\n${t.gap}\r\n`)
        xterm.write(bytes, done)
      },
    }
    view.watch(id, screen)
    // It was made with a size of its own choosing.
    view.send({ type: 'resize', id, cols: xterm.cols, rows: xterm.rows })
    setTerm(xterm)
    return () => {
      view.unwatch(screen)
      resized.disconnect()
      typed.dispose()
      sized.dispose()
      xterm.dispose()
      dropStyles()
    }
  }, [view, id, command.kind])

  useEffect(() => {
    if (term) term.options.theme = isDark ? dark : light
  }, [term, isDark])
  useEffect(() => {
    if (!term) return
    term.options.disableStdin = !typing
    term.options.cursorInactiveStyle = typing ? 'outline' : 'none'
  }, [term, typing])
  // On touch it would open the keyboard over the output before anyone asked for it.
  useEffect(() => {
    if (term && typing && !coarse) term.focus()
  }, [term, typing, coarse])

  // xterm.js 6 scrolls with a wheel only.
  const drag = useRef<{ y: number; rest: number } | null>(null)
  const lineHeight = () => (box.current?.querySelector('.xterm-screen')?.clientHeight ?? 0) / (term?.rows ?? 1) || 16

  return (
    <>
      <div
        ref={box}
        className="terminal-screen"
        data-typing={typing || undefined}
        onPointerDown={(e) => {
          if (e.pointerType === 'touch') drag.current = { y: e.clientY, rest: 0 }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || e.pointerType !== 'touch') return
          const moved = (d.y - e.clientY) / lineHeight() + d.rest
          const lines = Math.trunc(moved)
          drag.current = { y: e.clientY, rest: moved - lines }
          if (lines) term?.scrollLines(lines)
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
      />
      {typing && coarse ? (
        <fieldset className="terminal-keys" aria-label={t.keys.label}>
          {keys.map((k) => (
            <button
              key={k.name}
              type="button"
              className="button small"
              aria-label={k.name}
              // Pressed without taking the focus, or the keyboard would close.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => view.send({ type: 'input', id, data: k.send })}
            >
              {'Icon' in k ? <k.Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : k.name}
            </button>
          ))}
        </fieldset>
      ) : null}
    </>
  )
}
