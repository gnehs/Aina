/**
 * The latest changes of all projects, one day after another, in the words of a project's history. Nothing is
 * undone here: each leads to the history it is in.
 */
import { Button, Loading } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/history.css'
import { Fragment, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Change } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { latest } from '../../state/latest'
import { navigate } from '../../state/router'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { dayOf } from '../format'
import { ChangeItem } from '../main/ChangeItem'
import { changesIn, type Entry, entriesOf } from '../main/changes'
import { describe, nodeOf } from '../main/describeChange'
import { openHistory } from '../overlays'

const t = text.notices
const POLL_MS = 5000

type Read = Output<'notices.changes'>
type NoticeChange = Read['changes'][number]

/**
 * The newest page put before what was already read, so that asking again keeps what "more" brought. When so
 * much is new that the two do not meet, only the newest page is kept.
 */
function joined(was: Read | null, first: Read): Read {
  const last = first.changes.at(-1)
  if (!was || !first.more || !last) return first
  const at = was.changes.findIndex((c) => c.id === last.id)
  if (at < 0) return first
  const older = was.changes.slice(at + 1)
  return { ...first, changes: [...first.changes, ...older], more: older.length ? was.more : first.more }
}

export function Changes() {
  const [all, setAll] = useState(false)
  /** How far the person had read before this look at the changes: the line is drawn there. */
  const readBefore = useRef<string | null | undefined>(undefined)
  return (
    <>
      <div className="notices-tools">
        <label className="check-row compact">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} />
          <span>{t.mine}</span>
        </label>
      </div>
      <List key={String(all)} all={all} readBefore={readBefore} />
    </>
  )
}

function List({ all, readBefore }: { all: boolean; readBefore: RefObject<string | null | undefined> }) {
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const projects = useWorkspace((s) => s.projects)
  const trees = useWorkspace((s) => s.trees)
  const revision = useWorkspace((s) => s.revision)

  const ask = useMemo(
    () =>
      latest(async () => {
        try {
          const first = await api.call('notices.changes', { all })
          if (readBefore.current === undefined) readBefore.current = first.seenAt
          setRead((was) => joined(was, first))
          setFailed(false)
        } catch {
          setFailed(true)
        }
      }),
    [all, readBefore],
  )
  useEffect(() => {
    void revision
    void ask()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void ask()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [ask, revision])

  const newest = read?.changes[0]?.at
  useEffect(() => {
    // The next look says it again if this one did not arrive.
    if (newest) api.call('notices.seen', { at: newest }).catch(() => {})
  }, [newest])

  // A change names its page by its id: the titles come with the trees.
  const wanted = [...new Set(read?.changes.map((c) => c.projectId))].join()
  useEffect(() => {
    for (const id of wanted.split(',')) {
      const project = projects.find((p) => p.id === id)
      if (project) void workspace.ensureTree(project.id)
    }
  }, [wanted, projects])

  const more = async () => {
    const last = read?.changes.at(-1)
    if (!last) return
    setBusy(true)
    try {
      const next = await api.call('notices.changes', { all, before: { at: last.at, id: last.id } })
      setRead((was) => was && { ...was, changes: [...was.changes, ...next.changes], more: next.more })
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const days = useMemo(() => {
    const found: { day: string; changes: NoticeChange[] }[] = []
    for (const c of read?.changes ?? []) {
      const day = dayOf(c.at)
      if (found.at(-1)?.day !== day) found.push({ day, changes: [] })
      found.at(-1)?.changes.push(c)
    }
    return found.map(({ day, changes }) => ({ day, entries: entriesOf(changes) }))
  }, [read])
  const reading = useMemo(() => {
    void trees
    return { byId: new Map(read?.changes.map((c) => [c.id, c])) }
  }, [read, trees])

  if (!read) {
    return failed ? (
      <p className="muted">{t.loadFailed}</p>
    ) : (
      <Loading of="list" count={5}>
        {text.main.loading}
      </Loading>
    )
  }
  if (!read.changes.length) return <p className="muted">{t.noChanges}</p>

  const before = readBefore.current
  /** The first one already read, when something newer stands over it. */
  const lineAt = before ? read.changes.find((c) => c.at <= before)?.id : undefined
  const lined = lineAt !== read.changes[0]?.id

  const projectOf = (c: Change) => {
    const id = read.changes.find((x) => x.id === c.id)?.projectId
    return projects.find((p) => p.id === id)
  }
  const toHistory = async (c: Change) => {
    const projectId = projectOf(c)?.id
    if (!projectId) return
    // A page made a moment ago may not be in the tree yet.
    if (!nodeOf(c) && c.rows.some((r) => r.node)) await workspace.refreshTree(projectId)
    const node = nodeOf(c)
    navigate(node ? { name: 'node', projectId, nodeId: node.id } : { name: 'project', projectId })
    openHistory({ projectId, nodeId: node?.id ?? null })
  }

  const row = (e: Entry) => {
    const [c] = changesIn(e)
    if (!c) return null
    return (
      <Fragment key={c.id}>
        {lined && changesIn(e).some((x) => x.id === lineAt) ? <li className="notices-seen">{t.seenLine}</li> : null}
        <ChangeItem
          entry={e}
          reading={reading}
          project={projectOf(c)?.name ?? ''}
          end={
            <Button small variant="ghost" aria-label={t.historyOf(describe(c))} onClick={() => void toHistory(c)}>
              {t.history}
            </Button>
          }
        />
      </Fragment>
    )
  }

  return (
    <>
      {days.map(({ day, entries }) => (
        <section key={day} className="change-day" aria-label={day}>
          <h2>{day}</h2>
          <ul className="change-list">{entries.map(row)}</ul>
        </section>
      ))}
      {read.more ? (
        <div className="notices-more">
          <Button disabled={busy} onClick={() => void more()}>
            {t.more}
          </Button>
        </div>
      ) : null}
    </>
  )
}
