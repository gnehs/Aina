import { Button } from '@aina/ui'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { NodeId } from '../../domain'
import { type Shown, useShown } from '../../state/past'
import { usePageClock, useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { copyText } from '../clipboard'
import { useIsWide } from '../hooks'
import { SaveStatus } from '../main/SaveStatus'
import { type EditorStatus, type Saving, SheetEditor } from './sheet/editor'
import './sheet/sheet.css'
import { describeEdit, forgetLosses, lossesOf, placeOf, watchLosses } from './sheet/unsaved'

export { ahead } from './sheet/ahead'

/** The spreadsheet. Loaded on its own, only when a sheet is opened. */
export default function View() {
  const shown = useShown()
  // A narrow screen has Univer's touch workbench. An editor is one or the other from its start.
  const mobile = !useIsWide()
  return shown && <SheetPane key={`${shown.nodeId} ${shown.at} ${mobile}`} shown={shown} mobile={mobile} />
}

function SheetPane({ shown, mobile }: { shown: Shown; mobile: boolean }) {
  const { projectId, nodeId, editable, at } = shown
  const host = useRef<HTMLDivElement>(null)
  const editing = useRef<SheetEditor | null>(null)
  const [status, setStatus] = useState<EditorStatus>('loading')
  const [saving, setSaving] = useState<Saving>('idle')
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
      at,
      readOnly: !editable,
      mobile,
      onStatus: setStatus,
      onSaving: setSaving,
    })
    editing.current = editor
    void editor.start()
    return () => {
      editing.current = null
      editor.dispose()
    }
  }, [projectId, nodeId, at, editable, mobile, attempt, started])

  const clock = usePageClock(projectId, nodeId, at !== null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a clock that moved means something was written
  useEffect(() => void editing.current?.poll(), [clock])

  return (
    <section className="sheet-pane" aria-label={text.sheet.label} aria-busy={status === 'loading'}>
      <div ref={host} className="sheet-host" data-status={status} data-readonly={!editable || undefined} />
      {status === 'loading' ? (
        <p className="sheet-overlay muted">
          <span className="late">{text.sheet.loading}</span>
        </p>
      ) : null}
      {status === 'failed' ? (
        <div className="sheet-overlay" role="alert">
          <p>{text.sheet.loadFailed}</p>
          <Button onClick={() => setAttempt((n) => n + 1)}>{text.sheet.retry}</Button>
        </div>
      ) : null}
      {editable ? <SaveStatus is={saving === 'waiting' ? 'offline' : saving} /> : null}
      <div className="sheet-notices">
        <div role="status">
          {saving === 'waiting' ? (
            <p className="sheet-waiting">
              <strong>{text.sheet.waiting}</strong> {text.sheet.waitingBody}
            </p>
          ) : null}
        </div>
        {at ? null : <LostEdits nodeId={nodeId} />}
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
    const done = await copyText(lines.map((l) => `${l.where}\t${l.what}`).join('\n'))
    setCopy({ of: lost, ok: done === 'copied' })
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
        <Button small onClick={() => void onCopy()}>
          {copy?.of !== lost ? t.copy : copy.ok ? t.copied : t.copyFailed}
        </Button>
        <Button small variant="primary" onClick={() => forgetLosses(place)}>
          {t.dismiss}
        </Button>
      </div>
    </section>
  )
}
