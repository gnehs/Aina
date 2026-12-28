import { AinaIcon } from '@aina/ui'
import '@blocknote/mantine/style.css'
import type { Dictionary } from '@blocknote/core'
import { filterSuggestionItems, TableHandlesExtension } from '@blocknote/core/extensions'
import { BlockNoteView, type Theme } from '@blocknote/mantine'
import {
  AddButton,
  BasicTextStyleButton,
  BlockTypeSelect,
  CreateLinkButton,
  DeleteButton,
  DragHandleMenu,
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  NestBlockButton,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  type SideMenuProps,
  SuggestionMenuController,
  TableHandle,
  TableHandleMenu,
  type TableHandleMenuProps,
  type TableHandleProps,
  TableHandlesController,
  TableRowHeaderItem,
  UnnestBlockButton,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useDictionary,
  useExtensionState,
  useSelectedBlocks,
} from '@blocknote/react'
import { MantineProvider } from '@mantine/core'
import { columnResizingPluginKey } from '@tiptap/pm/tables'
import { type ClipboardEvent, type DragEvent, type KeyboardEvent, useContext, useEffect, useMemo, useRef } from 'react'
import { openHere } from '../../../state/router'
import { workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { type Block, coerce, isList, MAX_LIST_DEPTH, NESTABLE, normalize, parseStoredImage, stable } from './blocks'
import { dates } from './dates'
import { EmbedsContext, ViewSetter } from './embeds'
import { ImageSettings } from './images'
import { placeholders } from './placeholder'
import { docSchema, type DocEditor as Editor } from './schema'
import type { DocSession, Surface } from './session'
import { veins } from './veins'
import { docWords } from './words'
import { writing } from './writing'

const t = text.doc.editor

/** The slash menu, in this order. What is not here is not offered. */
const MENU = [
  ...['heading', 'heading_2', 'heading_3', 'bullet_list', 'numbered_list', 'check_list', 'table', 'image'],
  ...['quote', 'code_block', 'divider', 'paragraph', 'emoji'],
]

const placeholderText = { heading: t.heading, bulletListItem: t.list, numberedListItem: t.list, checkListItem: t.list }

/** BlockNote's own words, with Aina's over them. */
const dictionaryOf = (words: Dictionary): Dictionary => ({
  ...words,
  placeholders: { ...words.placeholders, default: t.placeholder, ...placeholderText },
  slash_menu: Object.fromEntries(
    Object.entries(words.slash_menu).map(([key, item]) => [key, { ...item, title: t.items[key] ?? item.title }]),
  ) as Dictionary['slash_menu'],
})

/** Aina's own colour tokens, which already switch between light and dark. */
const theme: Theme = {
  textColor: {
    primary: 'var(--aina-ink)',
    menu: 'var(--aina-ink)',
    muted: 'var(--aina-ink-muted)',
    placeholder: 'var(--aina-ink-subtle)',
  },
  backgroundColor: {
    editor: 'var(--aina-paper)',
    menu: 'var(--aina-paper-raised)',
    hovered: 'var(--aina-hover)',
    selected: 'var(--aina-accent-soft)',
  },
  border: { color: 'var(--aina-line)', colorStrong: 'var(--aina-line-strong)' },
  focusRing: { color: 'var(--aina-accent)' },
  accent: { color: 'var(--aina-accent)' },
  fontFamily: { default: 'var(--aina-font)' },
  radius: { small: 'var(--aina-radius-s)', medium: 'var(--aina-radius-m)', large: 'var(--aina-radius-l)' },
  shadow: { default: 'var(--aina-shadow-pop)' },
}

/** One object for good: with a new one BlockNote takes every variable off the editor and puts it back. */
const themes = { light: theme, dark: theme }

/** The top-level block that holds `id`. */
function topOf(editor: Editor, id: string): string {
  let cur = editor.getBlock(id)
  for (let parent = cur && editor.getParentBlock(cur); parent; parent = editor.getParentBlock(parent)) cur = parent
  return cur?.id ?? id
}

/**
 * Another page's HTML with each picture as a link to it, or nothing: a doc shows the library's pictures
 * only, and the editor would draw a picture block for each before the save turned it into the same link.
 */
function withoutPictures(page: Document): string {
  for (const image of page.querySelectorAll('img')) {
    const source = image.getAttribute('src') ?? ''
    if (!/^https?:\/\//i.test(source)) {
      image.replaceWith(image.alt)
      continue
    }
    const link = page.createElement('a')
    link.href = source
    link.textContent = image.alt || source
    // A link inside a link is no link at all: one that already is keeps its own address.
    image.replaceWith(image.closest('a') ? link.textContent : link)
  }
  return page.body.innerHTML
}

type EditorBlock = Parameters<Editor['insertBlocks']>[0][number]

/**
 * Blocks arrive as JSON the server checked against the same shapes this schema holds; this is where
 * they are taken as the editor's own type.
 */
function isEditorBlock(b: unknown): b is EditorBlock {
  return !!b && typeof b === 'object' && 'type' in b && typeof b.type === 'string' && b.type in docSchema.blockSpecs
}
const editorBlocks = (bs: readonly Block[]): EditorBlock[] => bs.flatMap((b: unknown) => (isEditorBlock(b) ? [b] : []))

/**
 * Makes the editor's document equal `next`, replacing only blocks whose content differs and moving or
 * inserting only those out of place, so the block the person is typing in is left alone.
 */
function writeTo(editor: Editor, next: readonly Block[]) {
  editor.transact(() => {
    const keep = new Set(next.map((b) => b.id))
    const gone = editor.document.filter((b) => !keep.has(b.id))
    if (next.length === 0 || gone.length === editor.document.length) {
      editor.replaceBlocks(editor.document, next.length ? editorBlocks(next) : [{ type: 'paragraph' }])
      return
    }
    if (gone.length) editor.removeBlocks(gone)
    const current = new Map(editor.document.map((b) => [b.id, stable(normalize(b))]))
    for (const b of next) {
      const had = current.get(b.id)
      if (had !== undefined && had !== stable(b)) editor.replaceBlocks([b.id], editorBlocks([b]))
    }
    let order = editor.document.map((b) => b.id)
    for (const [i, b] of next.entries()) {
      const prev = next[i - 1]?.id
      const at = order.indexOf(b.id)
      const want = prev ? order.indexOf(prev) + 1 : 0
      if (at === want) continue
      if (at >= 0) editor.removeBlocks([b.id])
      const first = editor.document[0]
      if (prev) editor.insertBlocks(editorBlocks([b]), prev, 'after')
      else if (first) editor.insertBlocks(editorBlocks([b]), first.id, 'before')
      order = editor.document.map((x) => x.id)
    }
  })
}

/** Puts the cursor on an empty line right below the block: the one there, or a new one. */
function goBelow(editor: Editor, id: string) {
  const next = editor.getNextBlock(id)
  const empty = next?.type === 'paragraph' && Array.isArray(next.content) && next.content.length === 0
  const line = empty ? next : editor.insertBlocks([{ type: 'paragraph' }], id, 'after')[0]
  if (line) editor.setTextCursorPosition(line.id, 'start')
}

/** In the formatting toolbar while a picture is selected: the way to its settings without a pointer. */
function ImageSettingsButton({ editor }: { editor: Editor }) {
  const Components = useComponentsContext()
  const settings = useContext(ImageSettings)
  const [block, ...others] = useSelectedBlocks(editor)
  if (!Components || !editor.isEditable || others.length || block?.type !== 'image') return null
  if (!parseStoredImage(block.props.url)) return null
  const label = text.doc.image.settings
  return (
    <Components.FormattingToolbar.Button
      className="bn-button doc-toolbar-image"
      label={label}
      mainTooltip={label}
      icon={<AinaIcon name="tuning-2" />}
      onClick={() => settings(block.id)}
    />
  )
}

/** A link to somewhere on this Aina goes there in this tab; BlockNote opens every link in a new one. */
function followLink(event: Pick<MouseEvent, 'target' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'preventDefault'>) {
  const link = (event.target as Element).closest('a')
  const href = link?.getAttribute('href')
  if (!link || !href) return false
  event.preventDefault()
  if (event.metaKey || event.ctrlKey || event.shiftKey || !openHere(href)) {
    window.open(link.href, '_blank', 'noopener,noreferrer')
  }
  return true
}

/** Whether the block under the cursor may go under the item above it: the only nesting Markdown has. */
function canNest(editor: Editor): boolean {
  const { block, prevBlock } = editor.getTextCursorPosition()
  let depth = 1
  for (let up = editor.getParentBlock(block); up; up = editor.getParentBlock(up)) depth++
  return !!prevBlock && isList(prevBlock) && (isList(block) || NESTABLE.has(block.type)) && depth < MAX_LIST_DEPTH
}

function NestWhereAllowed({ editor }: { editor: Editor }) {
  // Read for the sake of being drawn again as the selection moves.
  useSelectedBlocks(editor)
  return canNest(editor) ? <NestBlockButton /> : null
}

/** BlockNote's menus without what Markdown cannot write: colours, a header column, column widths. */
function AinaDragMenu() {
  const t = useDictionary()
  return (
    <DragHandleMenu>
      <RemoveBlockItem>{t.drag_handle.delete_menuitem}</RemoveBlockItem>
      <TableRowHeaderItem>{t.drag_handle.header_row_menuitem}</TableRowHeaderItem>
    </DragHandleMenu>
  )
}

const AinaSideMenu = (props: SideMenuProps) => <SideMenu {...props} dragHandleMenu={AinaDragMenu} />

/** The same switch as in the drag handle's menu, on the first row's own menu. */
function HeaderRowItem({ orientation }: TableHandleMenuProps) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor(docSchema)
  const handle = useExtensionState(TableHandlesExtension, {
    selector: (s) => (s?.block ? { id: s.block.id, row: s.rowIndex } : undefined),
  })
  const block = handle && editor.getBlock(handle.id)
  if (!Components || orientation !== 'row' || handle?.row !== 0 || block?.type !== 'table') return null
  const on = !!block.content.headerRows
  return (
    <Components.Generic.Menu.Item
      className="bn-menu-item"
      checked={on}
      onClick={() => editor.updateBlock(block, { content: { ...block.content, headerRows: on ? undefined : 1 } })}
    >
      {editor.dictionary.drag_handle.header_row_menuitem}
    </Components.Generic.Menu.Item>
  )
}

function AinaTableMenu({ orientation = 'row' }: Partial<TableHandleMenuProps>) {
  return (
    <TableHandleMenu orientation={orientation}>
      <DeleteButton orientation={orientation} />
      {orientation === 'row' ? (
        <>
          <AddButton orientation="row" side="above" />
          <AddButton orientation="row" side="below" />
        </>
      ) : (
        <>
          <AddButton orientation="column" side="left" />
          <AddButton orientation="column" side="right" />
        </>
      )}
      <HeaderRowItem orientation={orientation} />
    </TableHandleMenu>
  )
}

const AinaTableHandle = (props: TableHandleProps) => <TableHandle {...props} tableHandleMenu={AinaTableMenu} />

export function DocEditor({
  session,
  editable,
  mirror,
  onEditor,
  onPictures,
  onPickPicture,
  onPickDatabase,
}: {
  session: DocSession
  editable: boolean
  /** Shows these blocks instead of being the session's editor: the Markdown editor's preview. */
  mirror?: readonly Block[]
  onEditor?: (editor: Editor | null) => void
  /** Picture files pasted or let go here, to go after the block `after`. */
  onPictures?: (files: File[], after: string | null) => void
  onPickPicture?: (after: string) => void
  onPickDatabase?: (after: string) => void
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: what a mirror starts with; it is written to after.
  const initial = useMemo(() => mirror ?? session.document(), [session])
  const dictionary = useMemo(() => dictionaryOf(docWords.get()), [])
  const editor = useCreateBlockNote(
    {
      schema: docSchema,
      dictionary,
      tables: { headers: true },
      links: { onClick: followLink },
      // Both of these write inline <style> elements, which the CSP blocks; doc.css and placeholder.ts
      // carry the same rules instead.
      disableExtensions: ['placeholder'],
      extensions: [placeholders(placeholderText, t.placeholder), veins, writing, dates],
      domAttributes: { editor: { 'aria-label': text.doc.label, 'aria-description': text.doc.leave } },
      _tiptapOptions: { injectCSS: false },
      ...(initial.length ? { initialContent: editorBlocks(initial) } : {}),
    },
    [session],
  )
  const embeds = useContext(EmbedsContext)
  const viewSetter = useMemo(
    () =>
      editable
        ? {
            choose(blockId: string, view: string) {
              const block = editor.getBlock(blockId)
              if (block?.type !== 'embed' || block.props.view === view) return
              embeds?.refocus(blockId)
              editor.updateBlock(block, { props: { view } })
            },
            travel(blockId: string, way: 'undo' | 'redo') {
              embeds?.refocus(blockId)
              editor[way]()
            },
          }
        : null,
    [editor, editable, embeds],
  )
  const composing = useRef(false)
  const applying = useRef(false)

  /** `typeBelow`, as the render it is now has it. */
  const below = useRef<() => boolean>(() => false)
  // A browser keeps one list of what to undo for the whole page: Cmd+Z in a field elsewhere, with nothing of
  // its own left to undo, goes on to what was typed here.
  useEffect(() => {
    const el = editor.domElement
    if (!el) return
    const keep = (e: InputEvent) => {
      // Words that come without a key take a selected block's place. Safari has settled where they go before it
      // says so, and sends nothing that React's own `onBeforeInput` is made of.
      if (e.inputType === 'insertText' && e.data && below.current()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        editor.insertInlineContent(e.data)
        return
      }
      if (!e.inputType.startsWith('history') || e.target !== el || editor.isFocused()) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    el.addEventListener('beforeinput', keep, true)
    return () => el.removeEventListener('beforeinput', keep, true)
  }, [editor])

  const mirrored = mirror !== undefined
  useEffect(() => {
    if (mirror) writeTo(editor, mirror)
  }, [editor, mirror])

  useEffect(() => {
    // A table's columns take no width by dragging: Markdown has nowhere to write it (decision 47).
    editor._tiptapEditor.unregisterPlugin(columnResizingPluginKey)
    if (mirrored) return
    const apply = (next: readonly Block[]) => {
      applying.current = true
      try {
        writeTo(editor, next)
      } finally {
        applying.current = false
      }
    }
    const surface: Surface = {
      read: () => {
        const doc = editor.document.map(normalize)
        const fixed = coerce(doc)
        if (fixed !== doc) apply(fixed)
        return [...fixed]
      },
      busy: () => (editor.isFocused() ? topOf(editor, editor.getTextCursorPosition().block.id) : null),
      composing: () => composing.current || !!editor.prosemirrorView?.composing,
      write: apply,
      cursor: () => {
        const { $anchor } = editor.prosemirrorState.selection
        return `${stable(normalize(editor.getTextCursorPosition().block))} ${$anchor.parentOffset}`
      },
      goBelow: (id) => goBelow(editor, id),
    }
    session.attach(surface)
    onEditor?.(editor)
    return () => {
      onEditor?.(null)
      session.detach()
    }
  }, [editor, session, onEditor, mirrored])

  /**
   * A picture, or any block with no text of its own, is selected as a whole, and what is typed would take its
   * place. The words go below it instead; Backspace and Delete still take it out.
   */
  const typeBelow = (): boolean => {
    if (!editable || !editor.isFocused() || editor.getSelection()) return false
    const { block } = editor.getTextCursorPosition()
    if (docSchema.blockSchema[block.type].content !== 'none') return false
    goBelow(editor, block.id)
    return true
  }
  below.current = typeBelow

  /** Tab nests only under a list item: Markdown has no indented paragraph, heading or table. */
  const onKeyDownCapture = (e: KeyboardEvent) => {
    // 229 is a key the input method takes; the words it makes come after.
    if ((e.key.length === 1 && !e.metaKey && !e.ctrlKey) || e.keyCode === 229) typeBelow()
    // On a button in or beside the text, Tab goes to the next one.
    if (e.key !== 'Tab' || e.shiftKey || !editor.isFocused()) return
    const { block } = editor.getTextCursorPosition()
    // A selected picture cannot nest: Tab goes on to its button in the toolbar instead.
    const button = block.type === 'image' ? e.currentTarget.querySelector<HTMLElement>('.doc-toolbar-image') : null
    if (button) {
      e.preventDefault()
      e.stopPropagation()
      button.focus()
      return
    }
    if (block.type === 'table' || block.type === 'codeBlock') return
    if (!canNest(editor)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  /**
   * Files among what is pasted or dropped are taken before the editor sees them: it would make a block with
   * nothing in it. Pasted text that carries a picture of itself (a word processor) stays text.
   */
  const takeFiles = (e: ClipboardEvent | DragEvent, data: DataTransfer | null, after: () => string | null) => {
    // Copied from a doc: the editor's own form of it says more than the HTML or a file would.
    if (!editable || !data || data.types.includes('blocknote/html')) return
    // Pasted while something in an embed has the focus, it is not the doc's.
    if (e.type === 'paste' && (e.target as Element).closest?.('.doc-embed-database')) return
    const html = data.getData('text/html')
    const page = html ? new DOMParser().parseFromString(html, 'text/html') : null
    const files = [...data.files]
    if (files.length && !page?.body.textContent?.trim()) {
      e.preventDefault()
      e.stopPropagation()
      onPictures?.(files, after())
      return
    }
    if (!page?.querySelector('img') || e.type !== 'paste') return
    e.preventDefault()
    e.stopPropagation()
    editor.pasteHTML(withoutPictures(page))
  }

  return (
    <div
      className="doc-editor"
      // BlockNote asks its own handler only in a doc that can be edited.
      onClickCapture={editable ? undefined : followLink}
      onKeyDownCapture={onKeyDownCapture}
      onPasteCapture={(e) =>
        takeFiles(e, e.clipboardData, () => topOf(editor, editor.getTextCursorPosition().block.id))
      }
      onDragOverCapture={(e) => {
        if (editable && e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDropCapture={(e) =>
        takeFiles(e, e.dataTransfer, () => {
          const at = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.bn-block-outer')
          return at?.dataset.id ? topOf(editor, at.dataset.id) : null
        })
      }
      // Words that come without a key: an emoji picker, dictation.
      onBeforeInputCapture={typeBelow}
      onCompositionStartCapture={() => {
        // Safari starts composing before it says which key was pressed.
        typeBelow()
        composing.current = true
      }}
      onCompositionEndCapture={() => {
        composing.current = false
        session.changed()
      }}
    >
      {/* Without CSS variables or global classes Mantine writes no <style> elements (CSP). */}
      <MantineProvider withCssVariables={false} withGlobalClasses={false} getRootElement={() => undefined}>
        <ViewSetter value={viewSetter}>
          <BlockNoteView
            editor={editor}
            editable={editable}
            theme={themes}
            formattingToolbar={false}
            slashMenu={false}
            sideMenu={false}
            tableHandles={false}
            filePanel={false}
            onChange={() => {
              if (!mirrored && !applying.current && !composing.current) session.changed()
            }}
            onSelectionChange={() => {
              if (!mirrored) session.released()
            }}
          >
            <FormattingToolbarController
              formattingToolbar={() => (
                <FormattingToolbar>
                  <BlockTypeSelect key="type" />
                  <BasicTextStyleButton basicTextStyle="bold" key="bold" />
                  <BasicTextStyleButton basicTextStyle="italic" key="italic" />
                  <BasicTextStyleButton basicTextStyle="strike" key="strike" />
                  <BasicTextStyleButton basicTextStyle="code" key="code" />
                  <NestWhereAllowed editor={editor} key="nest" />
                  <UnnestBlockButton key="unnest" />
                  <CreateLinkButton key="link" />
                  <ImageSettingsButton editor={editor} key="image" />
                </FormattingToolbar>
              )}
            />
            <SideMenuController sideMenu={AinaSideMenu} />
            <TableHandlesController tableHandle={AinaTableHandle} />
            <SuggestionMenuController
              triggerCharacter="/"
              getItems={async (query) =>
                filterSuggestionItems(
                  MENU.flatMap((key) => {
                    const item = getDefaultReactSlashMenuItems(editor).find((i) => 'key' in i && i.key === key)
                    if (!item) return []
                    const { subtext: _words, group: _heading, ...plain } = item
                    if (key !== 'image') return plain
                    const pick = () => onPickPicture?.(topOf(editor, editor.getTextCursorPosition().block.id))
                    const picture = { ...plain, onItemClick: pick }
                    // Right after pictures, being the other thing that is put in from a window.
                    if (!onPickDatabase) return picture
                    const e = text.doc.embed.database
                    const database = {
                      title: e.name,
                      aliases: [e.name, 'data', 'database', '資料庫'],
                      icon: <AinaIcon name="database" />,
                      onItemClick: () => onPickDatabase(topOf(editor, editor.getTextCursorPosition().block.id)),
                    }
                    return [picture, database]
                  }),
                  query,
                )
              }
            />
          </BlockNoteView>
        </ViewSetter>
      </MantineProvider>
    </div>
  )
}

export const blockIn = (root: HTMLElement, blockId: string) =>
  root.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(blockId)}"]`)

/** Scrolls to a block from a search hit, puts the cursor at its start and marks it for a moment. */
export function jumpToBlock(editor: Editor, root: HTMLElement, blockId: string): boolean {
  const el = blockIn(root, blockId)
  if (!el || !editor.getBlock(blockId)) return false
  el.scrollIntoView({ block: 'center' })
  editor.setTextCursorPosition(blockId, 'start')
  editor.focus()
  el.classList.add('doc-jumped')
  setTimeout(() => el.classList.remove('doc-jumped'), 2400)
  workspace.clearJump()
  return true
}
