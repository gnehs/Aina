/** Who wrote what beside the text: what agents changed since the doc was last looked at. */

import { Button } from '@aina/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { shownAgent } from '../../../../../server/src/core/actor'
import { api } from '../../../api/client'
import type { NodeId, ProjectId } from '../../../domain'
import { failureOf, notify, reportFailure } from '../../../state/feedback'
import { useSinceSeen } from '../../../state/lastView'
import { workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { absoluteTime, relativeTime } from '../../format'
import { openHistory } from '../../overlays'
import { ActorAvatar, Note } from '../../parts'
import { type AgentChange, agentChange, type Run, rowOf, runsIn, unexplained } from './marks'
import type { DocEditor } from './schema'
import type { DocSession } from './session'
import { drawVeins, type Vein } from './veins'

const t = text.doc.marks
/** Long enough for the text itself to be on screen first, and for a burst of changes to be read once. */
const WAIT_MS = 600
/** Questions to the history at a time. The first goes alone: mostly nothing is new. */
const ASIDE = 4
const sameRuns = (a: readonly Run[], b: readonly Run[]) =>
  a.length === b.length && a.every((r, i) => r.change === b[i]?.change && r.ids.join() === b[i].ids.join())
const nameOf = (run: Run) => `${run.change.id} ${run.nth}`

type Doc = { readonly projectId: ProjectId; readonly nodeId: NodeId; readonly session: DocSession }
export type Marks = {
  readonly runs: readonly Run[]
  /** Those that have not been on the screen, once that is known. */
  readonly unseen: readonly Run[]
  readonly look: (nowOnScreen: readonly string[]) => void
  /** Puts away what is said of a change, at all its places. */
  readonly dismiss: (changeId: string) => void
}

/** `wanted` is false for a guest, for whoever may only look, and in a restore point. */
export function useMarks({ projectId, nodeId, session }: Doc, basis: number, wanted: boolean): Marks {
  const [found, setFound] = useState<readonly Run[]>([])
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set())
  const [looked, setLooked] = useState<ReadonlySet<string> | null>(null)
  const { since, saw } = useSinceSeen(nodeId)
  const known = useRef(new Map<number, AgentChange | null>()).current

  useEffect(() => {
    if (!wanted || basis < 0) return
    let live = true
    const explain = async () => {
      const versions = session.versions()
      const ask = unexplained(versions, known)
      for (let asked = false; ask.length; asked = true) {
        const some = ask.splice(0, asked ? ASIDE : 1)
        const answers = await Promise.all(
          some.map(({ blockId }) =>
            api.call('history.read_changes', { projectId, kind: 'content', row: rowOf(nodeId, blockId), limit: 1 }),
          ),
        )
        if (!live) return
        for (const [i, { rev }] of some.entries()) {
          const change = answers[i]?.changes[0]
          // Written once more since: the version it has by now is asked about when that is read.
          if (change?.rev !== rev) continue
          saw(change.at)
          const old = change.at <= since
          known.set(rev, old ? null : agentChange(change, nodeId))
          // Everything still to ask about is older.
          if (old) for (const rest of ask.splice(0)) known.set(rest.rev, null)
        }
      }
      const next = runsIn(versions, known)
      setFound((had) => (sameRuns(had, next) ? had : next))
    }
    // Without an answer nothing is marked; the next version read asks again.
    const timer = setTimeout(() => void explain().catch(() => undefined), WAIT_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [wanted, basis, projectId, nodeId, session, since, saw, known])

  const runs = useMemo(() => found.filter((r) => !dismissed.has(r.change.id)), [found, dismissed])
  const unseen = useMemo(() => (looked ? runs.filter((r) => !looked.has(nameOf(r))) : []), [runs, looked])
  const look = useCallback((names: readonly string[]) => {
    setLooked((had) => (had && names.every((n) => had.has(n)) ? had : new Set([...(had ?? []), ...names])))
  }, [])

  const dismiss = useCallback((changeId: string) => setDismissed((had) => new Set([...had, changeId])), [])

  return { runs, unseen, look, dismiss }
}

/** Beside the title when there is something further down. Pressed, it goes to the next one. */
export function News({ unseen, onJump }: { unseen: readonly Run[]; onJump: (run: Run) => void }) {
  const [next] = unseen
  if (!next) return null
  const by = next.change.actor
  const others = new Set(unseen.map((r) => shownAgent(r.change.actor).id)).size - 1
  return (
    <button type="button" className="doc-news" onClick={() => onJump(next)}>
      <ActorAvatar actor={by} />
      <span className="doc-news-words">{t.news(shownAgent(by).name, others, unseen.length)}</span>
    </button>
  )
}

function what({ change, ids }: Run) {
  const added = ids.every((id) => change.wrote.get(id) === 'added')
  return added ? t.added(ids.length) : t.changed(ids.length)
}

function AgentNote({ run, projectId, nodeId, session, onDismiss }: Doc & { run: Run; onDismiss: () => void }) {
  const [busy, setBusy] = useState(false)
  const { change, nth, of } = run
  const { actor, reason, at } = change
  const history = () => openHistory({ projectId, nodeId })
  const undo = async () => {
    setBusy(true)
    // What is being typed goes first: only then can the server tell whether it is in the way.
    await session.save()
    const r = await workspace.undo(projectId, { changeId: change.id })
    setBusy(false)
    if (r.ok) return notify(text.history.undoneToast, { type: 'success' })
    if (failureOf(r.error).code !== 'undo_conflict') return reportFailure(r.error)
    const action = { label: t.show, onAction: history }
    notify(t.notUndone, { type: 'warning', description: t.notUndoneBody, action, duration: 9000 })
  }
  const who = (
    <>
      {shownAgent(actor).name}
      <span className="visually-hidden">{t.of(actor.onBehalfOf.name)}</span>
    </>
  )
  if (nth > 1)
    return <Note avatar={<ActorAvatar actor={actor} size={20} />} who={who} when={`${what(run)}${t.sameChange}`} />
  return (
    <Note
      avatar={<ActorAvatar actor={actor} size={32} />}
      who={who}
      when={
        <>
          {what(run)} · <time title={absoluteTime(at)}>{relativeTime(at)}</time>
        </>
      }
      actions={
        <>
          <Button small variant="ghost" busy={busy} onClick={() => void undo()}>
            {t.undo(of)}
          </Button>
          <Button small variant="ghost" onClick={history}>
            {t.show}
          </Button>
          <Button small variant="ghost" onClick={onDismiss}>
            {t.dismiss}
          </Button>
        </>
      }
    >
      {reason ? (
        <span className="doc-note-reason" title={reason}>
          {t.reason(reason)}
        </span>
      ) : null}
    </Note>
  )
}

/** What is being written stays where it is on the screen when the space above it changes. */
function holdCaret(page: HTMLElement): () => void {
  const at = page.contains(document.activeElement) ? document.getSelection()?.anchorNode : null
  const line = (at instanceof Element ? at : at?.parentElement)?.closest('.bn-block-outer')
  const scroller = page.closest('.main-scroll')
  if (!line || !scroller) return () => {}
  const before = line.getBoundingClientRect().top
  return () => scroller.scrollBy(0, line.getBoundingClientRect().top - before)
}

/** Between a block and the note under it, and between two notes beside the text. */
const GAP = 12

/**
 * The notes lie over the page, never in the document: what is typed, copied or read out there is only the
 * text. With room they stand beside it; without, each under its blocks, which leave as much space as it takes.
 */
export function Notes({ marks: { runs, look, dismiss }, editor, ...doc }: Doc & { marks: Marks; editor: DocEditor }) {
  const layer = useRef<HTMLDivElement>(null)
  // What comes after this came while the doc was open.
  const [openedAt] = useState(() => doc.session.versions().basis)
  const drawn = useRef('')

  useLayoutEffect(() => {
    const over = layer.current
    const page = editor.domElement
    if (!over || !page || (!runs.length && !drawn.current)) return
    let again: ReturnType<typeof setTimeout> | undefined
    // The blocks may have been put in anew, without the line they had.
    drawn.current = ''

    const place = () => {
      const notes = [...over.children].filter((n) => n instanceof HTMLElement)
      const beside = getComputedStyle(over).getPropertyValue('--beside').trim() === 'yes'
      const heights = notes.map((n) => n.offsetHeight)
      const veins = new Map<string, Vein>()
      for (const [i, { ids, change }] of runs.entries()) {
        const fresh = change.rev > openedAt
        for (const id of ids) {
          const last = id === ids.at(-1)
          const room = last && !beside ? (heights[i] ?? 0) + 2 * GAP : 0
          veins.set(id, { fresh, first: id === ids[0], last, room })
        }
      }
      const look = JSON.stringify([...veins])
      if (look !== drawn.current) {
        clearTimeout(again)
        const stay = holdCaret(page)
        if (drawVeins(editor, veins)) drawn.current = look
        else again = setTimeout(place, 300)
        stay()
      }

      const from = over.getBoundingClientRect().top
      const blockOf = (id: string) => page.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)
      let free = 0
      const tops = runs.map(({ ids }, i) => {
        const blocks = [blockOf(ids[0] ?? ''), blockOf(ids.at(-1) ?? '')].filter((b) => b !== null)
        const [first] = blocks
        const last = blocks.at(-1)
        if (!first || !last) return null
        if (!beside) return last.getBoundingClientRect().bottom - from + GAP
        const words = first.querySelector('.bn-inline-content') ?? first
        const top = Math.max(free, words.getBoundingClientRect().top - from)
        free = top + (heights[i] ?? 0) + GAP
        return top
      })
      for (const [i, note] of notes.entries()) {
        const top = tops[i] ?? null
        note.dataset.placed = top === null ? 'no' : 'yes'
        if (top !== null) note.style.top = `${Math.round(top)}px`
      }
    }

    place()
    const sizes = new ResizeObserver(place)
    sizes.observe(page)
    for (const note of over.children) sizes.observe(note)
    const views = new IntersectionObserver(
      (entries) =>
        look(
          entries.flatMap(({ isIntersecting, target }) =>
            isIntersecting ? [target.getAttribute('data-run') ?? ''] : [],
          ),
        ),
      { threshold: 0.5 },
    )
    for (const note of over.children) views.observe(note)
    return () => {
      clearTimeout(again)
      sizes.disconnect()
      views.disconnect()
    }
  }, [runs, editor, look, openedAt])

  return (
    <aside className="doc-notes" ref={layer} aria-label={t.label} hidden={!runs.length}>
      {runs.map((run) => (
        <div
          key={nameOf(run)}
          className="doc-note"
          data-run={nameOf(run)}
          data-new={run.change.rev > openedAt || undefined}
        >
          <AgentNote {...doc} run={run} onDismiss={() => dismiss(run.change.id)} />
        </div>
      ))}
    </aside>
  )
}
