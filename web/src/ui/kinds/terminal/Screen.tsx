import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { notify } from '../../../state/feedback'
import { text } from '../../../text'
import { copyText } from '../../clipboard'
import { useMediaQuery } from '../../hooks'
import { type Emulator, openEmulator } from './emulator'
import type { Command, Screen, TerminalView } from './live'

const t = text.terminal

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

const READABLE = 'aina-terminal-readable'
/** Whether a screen reader should find the output. Remembered in this browser. */
function useReadable() {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(READABLE) === 'on'
    } catch {
      return false
    }
  })
  const toggle = () => {
    setOn(!on)
    try {
      localStorage.setItem(READABLE, on ? 'off' : 'on')
    } catch {
      // Storage can be blocked; it still holds for this screen.
    }
  }
  return { on, toggle }
}

/** One command's output, or a shell to type in. Made anew for each: give it the command's id as its key. */
export function CommandScreen({
  view,
  command,
  onLeave,
}: {
  view: TerminalView
  command: Command
  /** The person asked, with the keyboard, to be let out of the shell and back to what is before it. */
  onLeave: () => void
}) {
  const { id } = command
  const typing = command.kind === 'shell' && command.end === null
  const box = useRef<HTMLDivElement>(null)
  const [emulator, setEmulator] = useState<Emulator | null>(null)
  const isDark = useMediaQuery('(prefers-color-scheme: dark)')
  const coarse = useMediaQuery('(pointer: coarse)')
  const readable = useReadable()
  const after = useRef<HTMLElement>(null)
  const leave = useRef(onLeave)
  leave.current = onLeave

  // Its colours follow below, without starting over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: isDark is only what it starts with
  useEffect(() => {
    if (!box.current) return
    const own = openEmulator(box.current, {
      bareLines: command.kind === 'command',
      label: command.kind === 'shell' ? t.field : t.output,
      dark: isDark,
      typed: (data) => view.type(id, data),
      resized: (cols, rows) => view.send({ type: 'resize', id, cols, rows }),
      leave: (to) => (to === 'after' && after.current ? after.current.focus() : leave.current()),
      mayOpen: (address) => confirm(t.openLink(address)),
    })
    const screen: Screen = {
      begin: own.clear,
      write(bytes, { gap, old }, done) {
        if (gap) own.write(`\r\n${t.gap}\r\n`, old)
        own.write(bytes, old, done)
      },
    }
    view.watch(id, screen)
    // It was made with a size of its own choosing.
    view.send({ type: 'resize', id, ...own.size })
    setEmulator(own)
    return () => {
      view.unwatch(screen)
      own.close()
    }
  }, [view, id, command.kind])

  useEffect(() => emulator?.setDark(isDark), [emulator, isDark])
  useEffect(() => emulator?.setTyping(typing), [emulator, typing])
  useEffect(() => emulator?.setReadable(readable.on), [emulator, readable.on])
  // On touch it would open the keyboard over the output before anyone asked for it.
  useEffect(() => {
    if (typing && !coarse) emulator?.focus()
  }, [emulator, typing, coarse])

  const finger = useRef<number | null>(null)
  const copy = async () => {
    const done = await copyText(emulator?.allText() ?? '')
    if (done === 'copied') notify(t.copied, { type: 'success' })
    else if (done === 'empty') notify(t.copyNothing, { type: 'info' })
    else notify(t.copyFailed, { type: 'error' })
  }

  return (
    <>
      <button
        type="button"
        className="button small terminal-readable"
        aria-pressed={readable.on}
        onClick={readable.toggle}
      >
        {t.readable}
      </button>
      {/* A finger scrolls, so it cannot select. */}
      {coarse && !typing ? (
        <button type="button" className="button small terminal-copy" onClick={() => void copy()}>
          <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
          {t.copyAll}
        </button>
      ) : null}
      <div
        ref={box}
        className="terminal-screen"
        data-typing={typing || undefined}
        onPointerDown={(e) => {
          if (e.pointerType === 'touch') finger.current = e.clientY
        }}
        onPointerMove={(e) => {
          if (finger.current === null) return
          emulator?.scroll(finger.current - e.clientY)
          finger.current = e.clientY
        }}
        onPointerUp={() => {
          finger.current = null
        }}
        onPointerCancel={() => {
          finger.current = null
        }}
      />
      {/* What comes after the shell, so that Tab goes on from here. */}
      {typing && !coarse ? (
        <p
          ref={(el) => {
            after.current = el
          }}
          className="terminal-hint muted"
          tabIndex={-1}
        >
          {t.fieldHint}
        </p>
      ) : null}
      {typing && coarse ? (
        <fieldset
          ref={(el) => {
            after.current = el
          }}
          className="terminal-keys"
          aria-label={t.keys.label}
          tabIndex={-1}
        >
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
