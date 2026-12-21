import './doc/doc.css'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isReadOnly, type NodeId, type ProjectId } from '../../domain'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { textOf } from './doc/blocks'
import { DocEditor, jumpToBlock } from './doc/DocEditor'
import type { DocEditor as Editor } from './doc/schema'
import { anyUnsaved, type DocSession, type OpenClash, sessionFor, statusText } from './doc/session'

const POLL_MS = 3000

/** Asks before closing the tab while any doc has work the server has not taken. */
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!anyUnsaved()) return
  e.preventDefault()
  e.returnValue = text.doc.leaveWarning
}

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
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    window.addEventListener('online', online)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', onBeforeUnload)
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
  return (
    <section className="doc" aria-label={text.doc.label} ref={root}>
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
      </div>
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
      <DocEditor key={`${nodeId}:${state.loaded}`} session={session} editable={editable} onEditor={onEditor} />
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
