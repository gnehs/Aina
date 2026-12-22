import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isReadOnly, type NodeId, type ProjectId } from '../../domain'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { type EditorStatus, type Saving, SheetEditor } from './sheet/editor'
import './sheet/sheet.css'
import { describeEdit, forgetLosses, lossesOf, placeOf, watchLosses } from './sheet/unsaved'

/** Below this width the editor uses Univer's touch workbench. Decided once, when the sheet opens. */
const MOBILE_MAX = 767

/** The spreadsheet. Loaded on its own, only when a sheet is opened. */
export default function View() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  if (route.name !== 'node' || !project) return null
  return (
    <SheetPane key={route.nodeId} projectId={route.projectId} nodeId={route.nodeId} readOnly={isReadOnly(project)} />
  )
}

function SheetPane({ projectId, nodeId, readOnly }: { projectId: ProjectId; nodeId: NodeId; readOnly: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<EditorStatus>('loading')
  const [saving, setSaving] = useState<Saving>('fine')
  const [attempt, setAttempt] = useState(0)
  // Univer takes focus when it loads, which would end a name still being typed, so a new sheet waits for it.
  const naming = useWorkspace((s) => s.renaming !== null)
  const [started, setStarted] = useState(!naming)
  if (!started && !naming) setStarted(true)

  useEffect(() => {
    const container = host.current
    if (!container || !started || attempt < 0) return
    const editor = new SheetEditor({
      container,
      projectId,
      nodeId,
      readOnly,
      mobile: matchMedia(`(max-width: ${MOBILE_MAX}px)`).matches,
      onStatus: setStatus,
      onSaving: setSaving,
    })
    void editor.start()
    return () => editor.dispose()
  }, [projectId, nodeId, readOnly, attempt, started])

  return (
    <section className="sheet-pane" aria-label={text.sheet.label} aria-busy={status === 'loading'}>
      <div ref={host} className="sheet-host" data-status={status} />
      {status === 'loading' ? (
        <p className="sheet-overlay muted">
          <span className="late">{text.sheet.loading}</span>
        </p>
      ) : null}
      {status === 'failed' ? (
        <div className="sheet-overlay" role="alert">
          <p>{text.sheet.loadFailed}</p>
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            {text.sheet.retry}
          </button>
        </div>
      ) : null}
      <div className="sheet-notices">
        <div role="status">
          {saving === 'waiting' ? (
            <p className="sheet-waiting">
              <strong>{text.sheet.waiting}</strong> {text.sheet.waitingBody}
            </p>
          ) : null}
        </div>
        <LostEdits nodeId={nodeId} />
      </div>
    </section>
  )
}

const shownLines = 20

/** Edits the server did not take, with their content, until the person has seen them. */
function LostEdits({ nodeId }: { nodeId: NodeId }) {
  const place = placeOf(nodeId)
  const lost = useSyncExternalStore(
    useCallback((onChange) => watchLosses(place, onChange), [place]),
    () => lossesOf(place),
  )
  const [copy, setCopy] = useState<{ of: typeof lost; ok: boolean } | null>(null)
  if (lost.length === 0) return null
  const t = text.sheet.lost
  const why = [...new Set(lost.map(({ why: w }) => (w.code === 'refused' ? t.why.refused(w.message) : t.why[w.code])))]
  const lines = lost.flatMap(({ edit }) => describeEdit(edit))
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((l) => `${l.where}\t${l.what}`).join('\n'))
      setCopy({ of: lost, ok: true })
    } catch {
      // Refused on plain HTTP over a LAN address; the list itself can be selected.
      setCopy({ of: lost, ok: false })
    }
  }
  return (
    <section className="sheet-lost" role="alert" aria-label={t.title}>
      <h2>{t.title}</h2>
      {why.map((w) => (
        <p key={w}>{w}</p>
      ))}
      <p>{t.retype}</p>
      <dl>
        {lines.slice(0, shownLines).map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the same place can appear twice, and lines are never reordered.
          <div key={i}>
            <dt>{l.where}</dt>
            <dd>{l.what}</dd>
          </div>
        ))}
      </dl>
      {lines.length > shownLines ? <p className="muted">{t.more(lines.length - shownLines)}</p> : null}
      <div className="sheet-lost-actions">
        <button type="button" className="button small" onClick={() => void onCopy()}>
          {copy?.of !== lost ? t.copy : copy.ok ? t.copied : t.copyFailed}
        </button>
        <button type="button" className="button small primary" onClick={() => forgetLosses(place)}>
          {t.dismiss}
        </button>
      </div>
    </section>
  )
}
