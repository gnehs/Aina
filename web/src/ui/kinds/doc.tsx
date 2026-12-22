import './doc/doc.css'
import { ImagePlus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isReadOnly, type NodeId, type ProjectId } from '../../domain'
import type { FileInfo } from '../../state/files'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { imageBlockFor, textOf } from './doc/blocks'
import { DocEditor, jumpToBlock } from './doc/DocEditor'
import { ImageSettings, PendingPictures, PicturePicker, PictureSettings } from './doc/images'
import { addPictures, contentPath, sizeOf, usePendingPictures } from './doc/pictures'
import type { DocEditor as Editor } from './doc/schema'
import { type DocSession, newId, type OpenClash } from './doc/session'
import { sessionFor, statusText } from './doc/sessions'

const POLL_MS = 3000

function useSession(projectId: ProjectId, nodeId: NodeId): DocSession {
  const session = useMemo(() => sessionFor(projectId, nodeId), [projectId, nodeId])
  useEffect(() => {
    if (session.ready) void session.sync()
    else void session.load()
  }, [session])
  return session
}

/** Reads others' saves every few seconds while the page is visible, and right after any write here. */
function usePolling(session: DocSession) {
  const revision = useWorkspace((s) => s.revision)
  useEffect(() => {
    void revision
    void session.sync()
  }, [session, revision])
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void session.sync()
    }
    const timer = setInterval(tick, POLL_MS)
    const online = () => session.online()
    online()
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    window.addEventListener('online', online)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
      window.removeEventListener('online', online)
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
          <button type="button" className="button small ghost" onClick={onJump}>
            {t.jump}
          </button>
        ) : null}
        <button type="button" className="button small" onClick={() => session.resolve(clash.id, 'theirs')}>
          {t.keepTheirs}
        </button>
        <button type="button" className="button small primary" onClick={() => session.resolve(clash.id, 'mine')}>
          {t.keepMine}
        </button>
      </div>
    </li>
  )
}

function Doc({ projectId, nodeId, editable }: { projectId: ProjectId; nodeId: NodeId; editable: boolean }) {
  const session = useSession(projectId, nodeId)
  usePolling(session)
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  const jump = useWorkspace((s) => s.jump)
  const root = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [picking, setPicking] = useState<{ after: string | null } | null>(null)
  const [settingsOf, setSettingsOf] = useState<string | null>(null)
  const touched = useRef(false)
  const pending = usePendingPictures(nodeId)
  const onEditor = useCallback((e: Editor | null) => setEditor(e), [])

  useEffect(() => {
    if (!editor || !root.current || !jump || jump.nodeId !== nodeId) return
    const el = root.current
    const frame = requestAnimationFrame(() => void jumpToBlock(editor, el, jump.blockId))
    return () => cancelAnimationFrame(frame)
  }, [editor, jump, nodeId])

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

  if (state.phase === 'loading') return <p className="muted">{text.doc.loading}</p>
  if (state.phase === 'missing') return <p className="muted">{text.doc.gone}</p>
  if (state.phase === 'failed')
    return (
      <p className="muted">
        {text.doc.loadFailed}{' '}
        <button type="button" className="button small" onClick={() => void session.load()}>
          {text.doc.retry}
        </button>
      </p>
    )

  const status = statusText(state)
  const insertAt = (after: string | null) => setPicking({ after })
  /** Where the cursor is, once it has been anywhere; the end of the doc before that. */
  const cursor = () => {
    if (!editor || !touched.current) return null
    let block = editor.getTextCursorPosition().block
    for (let up = editor.getParentBlock(block); up; up = editor.getParentBlock(block)) block = up
    return block.id
  }
  const upload = (files: File[], after: string | null) => addPictures({ projectId, nodeId, session }, files, after)
  const choose = async (file: FileInfo, after: string | null) => {
    const size = await sizeOf(contentPath(projectId, file.id, file.version))
    session.insert(imageBlockFor(newId(), file.id, file.version, size), after)
  }
  return (
    <section
      className="doc"
      aria-label={text.doc.label}
      ref={root}
      onFocusCapture={(e) => {
        if ((e.target as Element).closest('.bn-editor')) touched.current = true
      }}
    >
      <div className="doc-status-row">
        {editable ? (
          <p className="doc-status" role="status" data-state={state.clashes.length ? 'conflict' : state.save.kind}>
            {status}
            {state.save.kind === 'failed' || state.save.kind === 'offline' ? (
              <button type="button" className="button small ghost" onClick={() => session.retry()}>
                {text.doc.save.retry}
              </button>
            ) : null}
          </p>
        ) : (
          <p className="doc-status">{text.doc.readOnly}</p>
        )}
        {editable ? (
          <button type="button" className="button small ghost doc-add-image" onClick={() => insertAt(cursor())}>
            <ImagePlus size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.doc.image.insert}
          </button>
        ) : null}
      </div>
      <PendingPictures uploads={pending} />
      {state.clashes.length ? (
        <ul className="doc-clashes" aria-live="polite">
          {state.clashes.map((c) => (
            <ClashCard
              key={c.id}
              clash={c}
              session={session}
              onJump={() => {
                if (editor && root.current) jumpToBlock(editor, root.current, c.id)
              }}
            />
          ))}
        </ul>
      ) : null}
      <ImageSettings.Provider value={setSettingsOf}>
        <DocEditor
          key={`${nodeId}:${state.loaded}`}
          session={session}
          editable={editable}
          onEditor={onEditor}
          onPictures={upload}
          onPickPicture={insertAt}
        />
      </ImageSettings.Provider>
      {picking ? (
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

/** The doc editor. Loaded on its own, only when a doc is opened. */
export default function View() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  if (route.name !== 'node' || !project) return null
  return <Doc key={route.nodeId} projectId={route.projectId} nodeId={route.nodeId} editable={!isReadOnly(project)} />
}
