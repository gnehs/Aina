import { Button, Loading } from '@aina/ui'
import './doc/doc.css'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { contentUrl } from '../../api/address'
import type { NodeId, ProjectId } from '../../domain'
import type { FileInfo } from '../../state/files'
import { type Shown, useShown } from '../../state/past'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { MarkdownButton } from '../main/MarkdownButton'
import { SaveStatus } from '../main/SaveStatus'
import { OnDemand } from '../OnDemand'
import { databaseBlockFor, imageBlockFor, textOf } from './doc/blocks'
import { blockIn, DocEditor, jumpToBlock } from './doc/DocEditor'
import { createEmbeds, databasePicker, EmbedsContext, embeddedRow, type RowAsked } from './doc/embeds'
import { ImageSettings, PendingPictures, PicturePicker, PictureSettings } from './doc/images'
import { MarkdownEditor, type MarkdownHandle } from './doc/MarkdownEditor'
import { News, Notes, useMarks } from './doc/Notes'
import { addPictures, sizeOf, usePendingPictures } from './doc/pictures'
import { type Insertable, takeRequests } from './doc/requests'
import type { DocEditor as Editor } from './doc/schema'
import { type DocSession, newId, type OpenClash } from './doc/session'
import { pastSession, sessionFor, troubleOf } from './doc/sessions'

const POLL_MS = 3000
const AS_MARKDOWN = 'aina.doc.markdown'

/** Which of the two editors this browser last chose. */
function useAsMarkdown() {
  const [on, set] = useState(() => {
    try {
      return localStorage.getItem(AS_MARKDOWN) === 'on'
    } catch {
      return false
    }
  })
  const toggle = () => {
    try {
      localStorage.setItem(AS_MARKDOWN, on ? 'off' : 'on')
    } catch {
      // Private windows: it holds until the page is closed.
    }
    set(!on)
  }
  return [on, toggle] as const
}

function useSession({ projectId, nodeId, at }: Shown): DocSession {
  const session = useMemo(
    () => (at ? pastSession(projectId, nodeId, at) : sessionFor(projectId, nodeId)),
    [projectId, nodeId, at],
  )
  useEffect(() => void session.open(), [session])
  return session
}

/** Reads others' saves every few seconds while the page is visible, and right after any write here. */
function usePolling(session: DocSession | null) {
  const revision = useWorkspace((s) => s.revision)
  useEffect(() => {
    void revision
    void session?.sync()
  }, [session, revision])
  useEffect(() => {
    if (!session) return
    const tick = () => {
      if (document.visibilityState === 'visible') void session.sync()
    }
    const timer = setInterval(tick, POLL_MS)
    session.online()
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [session])
}

function ClashCard({ clash, session, onJump }: { clash: OpenClash; session: DocSession; onJump: () => void }) {
  const t = text.doc.conflict
  const body =
    clash.theirs === null
      ? t.bodyDeletedTheirs(clash.who)
      : clash.mine === null
        ? t.bodyDeletedMine(clash.who)
        : t.body(clash.who)
  return (
    <li className="doc-clash" data-block={clash.id}>
      <p className="doc-clash-title">{t.title}</p>
      <p className="doc-clash-body">{body}</p>
      <div className="doc-clash-versions">
        <figure>
          <figcaption>{t.mine}</figcaption>
          <p className="doc-clash-text">{clash.mine ? textOf(clash.mine) || text.history.blockEmpty : t.deleted}</p>
        </figure>
        <figure>
          <figcaption>{t.theirs}</figcaption>
          <p className="doc-clash-text">{clash.theirs ? textOf(clash.theirs) || text.history.blockEmpty : t.deleted}</p>
        </figure>
      </div>
      <div className="doc-clash-actions">
        {clash.mine ? (
          <Button small variant="ghost" onClick={onJump}>
            {t.jump}
          </Button>
        ) : null}
        <Button small onClick={() => session.resolve(clash.id, 'theirs')}>
          {t.keepTheirs}
        </Button>
        <Button small onClick={() => session.resolve(clash.id, 'mine')}>
          {t.keepMine}
        </Button>
      </div>
    </li>
  )
}

function Doc({ shown }: { shown: Shown }) {
  const { projectId, nodeId, editable, at } = shown
  const session = useSession(shown)
  usePolling(at ? null : session)
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  const jump = useWorkspace((s) => s.jump)
  const guest = useWorkspace((s) => s.guest)
  const marks = useMarks({ projectId, nodeId, session }, state.basis, editable && !guest)
  const root = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [picking, setPicking] = useState<{ what: Insertable; after: string | null } | null>(null)
  const [settingsOf, setSettingsOf] = useState<string | null>(null)
  /** The row of an embedded database whose window is up; `n` sets one asked for again apart from the last. */
  const [row, setRow] = useState<{ n: number; asked: RowAsked } | null>(null)
  const embeds = useMemo(
    () => createEmbeds(projectId, at, (asked) => setRow((had) => ({ n: (had?.n ?? 0) + 1, asked }))),
    [projectId, at],
  )
  useEffect(() => () => embeds.close(), [embeds])
  const touched = useRef(false)
  const pending = usePendingPictures(nodeId)
  const onEditor = useCallback((e: Editor | null) => setEditor(e), [])
  const [asMarkdown, toggleMarkdown] = useAsMarkdown()
  const markdown = editable && asMarkdown
  const [source, setSource] = useState<MarkdownHandle | null>(null)

  useEffect(() => {
    const el = root.current
    if (!el || !jump || jump.nodeId !== nodeId || !(editor || source)) return
    const frame = requestAnimationFrame(() => {
      if (editor) jumpToBlock(editor, el, jump.blockId)
      else {
        source?.jump(jump.blockId)
        workspace.clearJump()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [editor, source, jump, nodeId])

  // Asked for from the details, which are not part of the page.
  const pick = useRef<(what: Insertable) => void>(() => {})
  useEffect(() => (editable ? takeRequests(nodeId, (what) => pick.current(what)) : undefined), [nodeId, editable])

  useEffect(() => {
    const el = root.current
    if (!el) return
    const marked = new Set(state.clashes.map((c) => c.id))
    for (const b of el.querySelectorAll<HTMLElement>('.bn-block-outer[data-clash]')) {
      if (!marked.has(b.dataset.id ?? '')) delete b.dataset.clash
    }
    for (const id of marked) {
      const b = el.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)
      if (b) b.dataset.clash = ''
    }
  })

  if (state.phase !== 'ready')
    return (
      <section className="doc" aria-label={text.doc.label} aria-busy={state.phase === 'loading'}>
        {state.phase === 'loading' ? (
          <Loading of="text">{text.main.loading}</Loading>
        ) : state.phase === 'missing' ? (
          <p className="muted">{text.doc.gone}</p>
        ) : (
          <p className="muted">
            {text.doc.loadFailed}{' '}
            <Button small onClick={() => void session.load()}>
              {text.doc.retry}
            </Button>
          </p>
        )}
      </section>
    )

  const trouble = troubleOf(state)
  const standing = state.clashes.length ? 'conflict' : state.save.kind
  const insertAt = (what: Insertable, after: string | null) => setPicking({ what, after })
  const pictureAt = (after: string | null) => insertAt('picture', after)
  const databaseAt = (after: string | null) => insertAt('database', after)
  /** Where the cursor is, once it has been anywhere; the end of the doc before that. */
  const cursor = () => {
    if (source) return source.cursorBlock()
    if (!editor || !touched.current) return null
    let block = editor.getTextCursorPosition().block
    for (let up = editor.getParentBlock(block); up; up = editor.getParentBlock(block)) block = up
    return block.id
  }
  pick.current = (what) => insertAt(what, cursor())
  const upload = (files: File[], after: string | null) => addPictures({ projectId, nodeId, session }, files, after)
  const choose = async (file: FileInfo, after: string | null) => {
    const asked = session.cursor()
    const size = await sizeOf(contentUrl(projectId, file.id, file.version))
    session.insert(imageBlockFor(newId(), file.id, file.version, size), after, asked)
  }
  const chooseDatabase = (target: NodeId, view: string, after: string | null) =>
    session.insert(databaseBlockFor(newId(), target, view), after, session.cursor())
  return (
    <section
      className="doc"
      aria-label={text.doc.label}
      ref={root}
      onFocusCapture={(e) => {
        if ((e.target as Element).closest('.bn-editor')) touched.current = true
      }}
    >
      <div className="doc-status-row" data-trouble={editable && trouble ? '' : undefined}>
        {editable ? (
          <>
            <SaveStatus is={standing} />
            {trouble ? (
              <p className="doc-status" role="status" data-state={standing}>
                {trouble}
                {state.save.kind === 'failed' || state.save.kind === 'offline' ? (
                  <Button small variant="ghost" onClick={() => session.retry()}>
                    {text.doc.save.retry}
                  </Button>
                ) : null}
              </p>
            ) : null}
          </>
        ) : at || guest ? null : (
          <p className="doc-status">{text.doc.readOnly}</p>
        )}
        <News
          unseen={marks.unseen}
          onJump={({ ids: [id = ''] }) =>
            root.current && blockIn(root.current, id)?.scrollIntoView({ block: 'center' })
          }
        />
      </div>
      {editable ? <MarkdownButton pressed={markdown} onClick={toggleMarkdown} /> : null}
      {state.clashes.length ? (
        <ul className="doc-clashes" aria-live="polite">
          {state.clashes.map((c) => (
            <ClashCard
              key={c.id}
              clash={c}
              session={session}
              onJump={() => {
                if (source) source.jump(c.id)
                else if (editor && root.current) jumpToBlock(editor, root.current, c.id)
              }}
            />
          ))}
        </ul>
      ) : null}
      <EmbedsContext.Provider value={embeds}>
        <ImageSettings.Provider value={setSettingsOf}>
          {markdown ? (
            <MarkdownEditor
              key={`${nodeId}:${state.loaded}`}
              session={session}
              onHandle={setSource}
              onPictures={upload}
              onPickPicture={pictureAt}
              onPickDatabase={databaseAt}
            />
          ) : (
            <DocEditor
              key={`${nodeId}:${state.loaded}`}
              session={session}
              editable={editable}
              onEditor={onEditor}
              onPictures={upload}
              onPickPicture={pictureAt}
              onPickDatabase={databaseAt}
            />
          )}
        </ImageSettings.Provider>
        {row ? <OnDemand key={row.n} of={embeddedRow} fallback={null} props={{ asked: row.asked }} /> : null}
      </EmbedsContext.Provider>
      {editor ? <Notes {...{ projectId, nodeId, session, marks, editor }} /> : null}
      {at ? null : <PendingPictures uploads={pending} />}
      {picking?.what === 'database' ? (
        <OnDemand
          of={databasePicker}
          fallback={null}
          props={{
            projectId,
            onClose: () => setPicking(null),
            onChoose: (target: NodeId, view: string) => chooseDatabase(target, view, picking.after),
          }}
        />
      ) : null}
      {picking?.what === 'picture' ? (
        <PicturePicker
          projectId={projectId}
          onClose={() => setPicking(null)}
          onFiles={(files) => upload(files, picking.after)}
          onChoose={(file) => void choose(file, picking.after)}
        />
      ) : null}
      {settingsOf && editor ? (
        <PictureSettings
          editor={editor}
          blockId={settingsOf}
          onClose={() => {
            setSettingsOf(null)
            // Back to the picture: the button that opened this may be gone with the toolbar.
            requestAnimationFrame(() => editor.focus())
          }}
        />
      ) : null}
    </section>
  )
}

/** Reads a doc that will most likely be opened next. One read before is brought up to date when it opens. */
export function ahead(projectId: ProjectId, nodeId: NodeId) {
  const session = sessionFor(projectId, nodeId)
  if (!session.ready) void session.open()
}

/** The doc editor. Loaded on its own, only when a doc is opened. */
export default function View() {
  const shown = useShown()
  return shown && <Doc key={`${shown.nodeId} ${shown.at}`} shown={shown} />
}
