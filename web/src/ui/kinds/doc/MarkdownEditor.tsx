import { Button } from '@aina/ui'
import { type ClipboardEvent, type DragEvent, useEffect, useRef, useState } from 'react'
import { CODE_IN_LINK } from '../../../../../server/src/kinds/doc/parsing'
import { text } from '../../../text'
import type { Block } from './blocks'
import { isBlankParagraph } from './blocks'
import { changesIn } from './changes'
import { browserCodec } from './codec'
import { DocEditor } from './DocEditor'
import type { DocSession, Surface } from './session'
import {
  blockAt,
  blocksOf,
  edited,
  folded,
  fromBlocks,
  type Memory,
  remember,
  type Source,
  spanOf,
  textOf,
} from './source'

/** What the page around the editor asks of it. */
export type MarkdownHandle = {
  /** The block the cursor is in, or null when it has been nowhere. */
  cursorBlock(): string | null
  /** Selects the Markdown of a block and shows it. */
  jump(blockId: string): void
}

/** Past this many places, or this much new text, the browser would work for seconds. */
const MOST_PLACES = 100
const MOST_TYPED = 20_000

/**
 * Puts `now` in the box as steps ⌘Z takes back, one for each place that differs, like a change from elsewhere
 * in the doc editor. Setting `value` would throw away every step before it; the browser has no other way that
 * keeps them, and none at all for a box without the focus. A change that is too much is set all the same.
 */
function rewrite(box: HTMLTextAreaElement, now: string) {
  if (box.value === now) return
  const spans = changesIn(box.value, now)
  const little = spans.length <= MOST_PLACES && spans.reduce((n, s) => n + s.put.length, 0) <= MOST_TYPED
  if (little && document.activeElement === box) {
    // The browser shows the place it changes, but the person is somewhere else.
    const scrolled: [Element, number][] = []
    for (let e: Element | null = box; e; e = e.parentElement) if (e.scrollTop) scrolled.push([e, e.scrollTop])
    // From the end, so that the places before stay where they are.
    for (const { start, end, put } of spans.toReversed()) {
      box.setSelectionRange(start, end)
      document.execCommand(put ? 'insertText' : 'delete', false, put)
    }
    for (const [e, top] of scrolled) e.scrollTop = top
  }
  if (box.value !== now) box.value = now
}

/** The preview follows the typing this long after it pauses. */
const PREVIEW_MS = 150

/**
 * The doc as Markdown on the left and, on the right, the same editor everyone reads it in. It is the
 * session's surface while it is open: saving, clashes and others' changes go the way they always do.
 */
export function MarkdownEditor({
  session,
  onHandle,
  onPictures,
}: {
  session: DocSession
  onHandle: (handle: MarkdownHandle | null) => void
  onPictures: (files: File[], after: string | null) => void
}) {
  const t = text.doc.markdown
  const area = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  /** While the text is written from here, and not typed. */
  const writing = useRef(false)
  const [preview, setPreview] = useState<{ blocks: Block[]; literal: string[] } | null>(null)
  const [pane, setPane] = useState<'write' | 'preview'>('write')
  const changed = useRef(() => {})
  const at = useRef<() => string | null>(() => null)

  useEffect(() => {
    const box = area.current
    if (!box) return
    const codec = browserCodec()
    const memory: Memory = new Map()
    // The editor left a blank line to type into at the end, which is no part of the doc.
    const known = new Set(session.versions().blocks.map((b) => b.id))
    const given = session.document()
    const last = given.at(-1)
    let source: Source = fromBlocks(
      last && isBlankParagraph(last) && !known.has(last.id) ? given.slice(0, -1) : given,
      codec,
    )
    remember(memory, source)
    box.value = textOf(source)
    let touched = false
    let timer: ReturnType<typeof setTimeout> | undefined

    /** The source brought up to what is in the box. */
    const current = () => {
      if (box.value !== textOf(source)) source = edited(source, box.value, codec, memory)
      return source
    }
    const write = (now: string) => {
      writing.current = true
      rewrite(box, now)
      writing.current = false
    }
    const show = () => {
      clearTimeout(timer)
      const s = current()
      setPreview({ blocks: blocksOf(s), literal: s.pieces.flatMap((p) => p.literal ?? []) })
    }
    const cursorBlock = () => (touched ? blockAt(current(), box.selectionStart, codec) : null)

    const surface: Surface = {
      read: () => blocksOf(current()),
      busy: () => (document.activeElement === box ? blockAt(current(), box.selectionStart, codec) : null),
      composing: () => composing.current,
      write: (next) => {
        const before = current()
        const [from, to] = [box.selectionStart, box.selectionEnd]
        const { source: after, moved } = folded(before, next, codec)
        source = after
        remember(memory, source)
        const now = textOf(source)
        if (now !== box.value) {
          // The cursor stays where it was in its own words, wherever those are now.
          const [start, end] = [moved(from), moved(to)]
          write(now)
          box.setSelectionRange(start, end)
        }
        show()
      },
      cursor: () => `${box.value.length} ${box.selectionStart}`,
      goBelow: (id) => {
        const span = spanOf(current(), id)
        if (!span) return
        // An empty line of its own: not the start of the block below.
        const rest = box.value.slice(span.end)
        const blank = (/^\s*/.exec(rest)?.[0] ?? '').split('\n').length - 1
        if (blank < (rest.trim() ? 4 : 2)) write(`${box.value.slice(0, span.end)}\n\n${rest}`)
        box.setSelectionRange(span.end + 2, span.end + 2)
      },
    }
    changed.current = () => {
      touched = true
      clearTimeout(timer)
      timer = setTimeout(show, PREVIEW_MS)
      session.changed()
    }
    at.current = cursorBlock
    session.attach(surface)
    show()
    onHandle({
      cursorBlock,
      jump: (id) => {
        const span = spanOf(current(), id)
        if (!span) return
        setPane('write')
        box.focus({ preventScroll: true })
        box.setSelectionRange(span.start, span.end)
        // The box is as tall as its text, so the page scrolls: by lines, to where the selection is.
        const lines = box.value.slice(0, span.start).split('\n').length - 1
        const line = Number.parseFloat(getComputedStyle(box).lineHeight) || 24
        box.scrollTop = lines * line - box.clientHeight / 2
        window.requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest' }))
      },
    })
    return () => {
      clearTimeout(timer)
      onHandle(null)
      session.detach()
    }
  }, [session, onHandle])

  const takeFiles = (e: ClipboardEvent | DragEvent, data: DataTransfer) => {
    const files = [...data.files]
    if (!files.length || data.getData('text/plain')) return
    e.preventDefault()
    onPictures(files, at.current())
  }

  return (
    <div className="doc-markdown" data-pane={pane}>
      <div className="doc-markdown-panes">
        {(['write', 'preview'] as const).map((p) => (
          <Button small variant="ghost" key={p} aria-pressed={pane === p} onClick={() => setPane(p)}>
            {t[p]}
          </Button>
        ))}
      </div>
      <textarea
        ref={area}
        className="doc-source"
        aria-label={t.source}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onInput={() => {
          if (!composing.current && !writing.current) changed.current()
        }}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={() => {
          composing.current = false
          changed.current()
          session.released()
        }}
        onSelect={() => session.released()}
        onBlur={() => session.released()}
        onPaste={(e) => takeFiles(e, e.clipboardData)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDrop={(e) => takeFiles(e, e.dataTransfer)}
      />
      <section className="doc-preview" aria-label={t.preview}>
        {preview?.literal[0] ? (
          <p className="doc-preview-note" role="status">
            {t.literal(preview.literal.length, preview.literal[0])}
            {CODE_IN_LINK.test(preview.literal[0]) ? t.codeInLink : null}
          </p>
        ) : null}
        {preview ? <DocEditor session={session} editable={false} mirror={preview.blocks} /> : null}
      </section>
    </div>
  )
}
