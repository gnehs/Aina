import { Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { type ClipboardEvent, type DragEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CODE_IN_LINK } from '../../../../../server/src/kinds/doc/parsing'
import { text } from '../../../text'
import type { Block } from './blocks'
import { isBlankParagraph } from './blocks'
import { changesIn } from './changes'
import { browserCodec } from './codec'
import { DocEditor } from './DocEditor'
import { formats, together } from './format'
import { syncScroll } from './scroll'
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
  startsOf,
  textOf,
} from './source'
import { type CommandName, commandOf, FormatToolbar } from './Toolbar'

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
    for (let e: Element | null = box; e; e = e.parentElement)
      if (e === box || e.scrollTop) scrolled.push([e, e.scrollTop])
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
  onPickPicture,
  onPickDatabase,
}: {
  session: DocSession
  onHandle: (handle: MarkdownHandle | null) => void
  onPictures: (files: File[], after: string | null) => void
  onPickPicture: (after: string | null) => void
  onPickDatabase: (after: string | null) => void
}) {
  const t = text.doc.markdown
  const area = useRef<HTMLTextAreaElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const typed = useRef(() => {})
  /** The cursor has been in the box: what is put in from outside goes where it is. */
  const entered = useRef(() => {})
  const composing = useRef(false)
  /** While the text is written from here, and not typed. */
  const writing = useRef(false)
  const [preview, setPreview] = useState<{ blocks: Block[]; literal: string[] } | null>(null)
  const [pane, setPane] = useState<'write' | 'preview'>('write')
  const changed = useRef(() => {})
  const at = useRef<() => string | null>(() => null)
  const root = useRef<HTMLDivElement>(null)

  // Says so to the page around, which then lays itself out for the two sides (doc.css).
  useLayoutEffect(() => {
    const page = root.current?.closest<HTMLElement>('.page')
    if (!page) return
    page.dataset.markdown = ''
    return () => {
      delete page.dataset.markdown
    }
  }, [])

  useEffect(() => {
    const box = area.current
    if (!box || !ruler.current || !scroller.current || !content.current) return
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
    const cursorBlock = () => (touched ? blockAt(current(), box.selectionStart, codec) : null)
    // From the text as last read: a few letters typed since move nothing that counts.
    const sync = syncScroll({
      box,
      ruler: ruler.current,
      preview: scroller.current,
      content: content.current,
      starts: () => startsOf(source, codec),
    })
    const show = () => {
      clearTimeout(timer)
      const s = current()
      // What was measured before now was measured with the places of the text as it was.
      sync.changed()
      setPreview({ blocks: blocksOf(s), literal: s.pieces.flatMap((p) => p.literal ?? []) })
    }
    typed.current = sync.typed
    entered.current = () => {
      touched = true
    }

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
          const top = box.scrollTop
          write(now)
          box.setSelectionRange(start, end)
          box.scrollTop = top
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
        // Once the tab with the box is on the screen.
        window.requestAnimationFrame(() => {
          box.focus({ preventScroll: true })
          box.setSelectionRange(span.start, span.end)
          sync.show(span.start)
        })
      },
    })
    return () => {
      clearTimeout(timer)
      sync.dispose()
      onHandle(null)
      session.detach()
    }
  }, [session, onHandle])

  /** One command of the toolbar, as one step ⌘Z takes back. It is saved and shown like what is typed. */
  const format = (name: CommandName) => {
    const box = area.current
    if (!box || composing.current) return
    if (name === 'image') return onPickPicture(at.current())
    if (name === 'database') return onPickDatabase(at.current())
    const { bold, italic, strike, code, link } = text.doc.toolbar
    const say = { bold, italic, strike, code, link, url: t.url, column: t.column }
    const was = { text: box.value, start: box.selectionStart, end: box.selectionEnd }
    const { edits, selection } = formats[name](was, say)
    box.focus({ preventScroll: true })
    const one = together(was.text, edits)
    if (one) {
      box.setSelectionRange(one.start, one.end)
      document.execCommand(one.put ? 'insertText' : 'delete', false, one.put)
    }
    box.setSelectionRange(...selection)
  }

  const takeFiles = (e: ClipboardEvent | DragEvent, data: DataTransfer) => {
    const files = [...data.files]
    if (!files.length || data.getData('text/plain')) return
    e.preventDefault()
    onPictures(files, at.current())
  }

  return (
    <div className="doc-markdown" data-pane={pane} ref={root}>
      {/* The tabs of a narrow screen, and the buttons over what is written. */}
      <div className="doc-markdown-head">
        <div className="doc-markdown-panes">
          {(['write', 'preview'] as const).map((p) => (
            <Button small variant="ghost" key={p} aria-pressed={pane === p} onClick={() => setPane(p)}>
              {t[p]}
            </Button>
          ))}
        </div>
        <FormatToolbar run={format} />
      </div>
      <textarea
        ref={area}
        className="doc-source"
        {...noAutofill}
        aria-label={t.source}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onInput={() => {
          if (writing.current) return
          typed.current()
          if (!composing.current) changed.current()
        }}
        onKeyDown={(e) => {
          const name = e.nativeEvent.isComposing ? undefined : commandOf(e)
          if (!name) return
          e.preventDefault()
          format(name)
        }}
        onFocus={() => entered.current()}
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
      {/* A stop for Tab: what scrolls must be reachable by the keyboard, with links in it or without. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls on its own */}
      <section className="doc-preview" aria-label={t.preview} tabIndex={0} ref={scroller}>
        <div className="doc-preview-content" ref={content}>
          {preview?.literal[0] ? (
            <p className="doc-preview-note" role="status">
              {t.literal(preview.literal.length, preview.literal[0], CODE_IN_LINK.test(preview.literal[0]))}
            </p>
          ) : null}
          {preview ? <DocEditor session={session} editable={false} mirror={preview.blocks} /> : null}
        </div>
      </section>
      <div className="doc-source-measure" aria-hidden="true">
        <div className="doc-source-ruler" ref={ruler} />
      </div>
    </div>
  )
}
