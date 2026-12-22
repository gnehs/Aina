import { useEffect, useRef, useState } from 'react'
import { isReadOnly, type NodeId, type ProjectId } from '../../domain'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { type EditorStatus, SheetEditor } from './sheet/editor'
import './sheet/sheet.css'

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
    })
    void editor.start()
    return () => editor.dispose()
  }, [projectId, nodeId, readOnly, attempt, started])

  return (
    <section className="sheet-pane" aria-label={text.sheet.label} aria-busy={status === 'loading'}>
      <div ref={host} className="sheet-host" data-status={status} />
      {status === 'loading' ? <p className="sheet-overlay muted">{text.sheet.loading}</p> : null}
      {status === 'failed' ? (
        <div className="sheet-overlay" role="alert">
          <p>{text.sheet.loadFailed}</p>
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            {text.sheet.retry}
          </button>
        </div>
      ) : null}
    </section>
  )
}
