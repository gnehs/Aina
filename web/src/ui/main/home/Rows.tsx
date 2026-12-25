import { AinaIcon } from '@aina/ui'
import { type ComponentProps, type DragEvent, type ReactNode, useEffect, useMemo, useState } from 'react'
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import { can, isReadOnly, type Project } from '../../../domain'
import { notify } from '../../../state/feedback'
import { automationRoute, calendarRoute, filesRoute, hrefOf, navigate, type Route } from '../../../state/router'
import { addUploads } from '../../../state/uploads'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { isShown } from '../../calendar/choices'
import { hidden, useHidden } from '../../calendar/useHidden'
import { carriesFiles, readDrop } from '../../files/drop'
import { approachFiles, passBy } from '../../kinds/ahead'
import { dayNumber, dayOf, today } from '../../kinds/database/dates'

/** The way to what a project has besides its pages, with how much there is once that is known. */
function Row({
  to,
  icon,
  name,
  count,
  ...link
}: { to: Route; icon: ReactNode; name: string; count: string } & ComponentProps<'a'>) {
  return (
    <a
      {...link}
      className="home-row"
      href={hrefOf(to)}
      onClick={(e) => {
        e.preventDefault()
        navigate(to)
      }}
    >
      {icon}
      <span className="home-row-name">{name}</span>
      <span className="home-row-count">{count}</span>
      <AinaIcon name="alt-arrow-right" />
    </a>
  )
}

/** How much is on the calendar in the next seven days, said only when something is. */
export function CalendarRow({ project }: { project: Project }) {
  const clock = useWorkspace((s) => s.clocks[project.id] ?? 0)
  const [read, setRead] = useState<Output<'calendar.events'>['projects'][number] | null>(null)
  const off = useHidden(project.id)
  const [again, setAgain] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a moved clock means something was written, and a tick that ended meanwhile that the answer may be from before it
  useEffect(() => {
    let live = true
    const from = today()
    const mark = hidden.mark(project.id)
    api.call('calendar.events', { projectId: project.id, from, to: dayOf(dayNumber(from) + 7) }).then(
      (r) => {
        if (!live) return
        if (!hidden.heard(project.id, r.hidden, mark)) setAgain((n) => n + 1)
        setRead(r.projects[0] ?? null)
      },
      () => live && setRead(null),
    )
    return () => {
      live = false
    }
  }, [project.id, clock, again])
  const count = useMemo(() => {
    if (!read || !('events' in read)) return ''
    const shown = new Set(
      read.sources.filter((s) => isShown({ projectId: read.projectId, nodeId: s.nodeId }, off)).map((s) => s.tableId),
    )
    const n = read.events.filter((e) => shown.has(e.tableId)).length
    return n ? text.calendar.soon(n) : ''
  }, [read, off])
  return (
    <Row
      to={calendarRoute(project.id)}
      icon={<AinaIcon name="calendar" />}
      name={text.calendar.title}
      count={count}
      aria-label={text.calendar.openFor(project.name)}
      aria-description={count}
    />
  )
}

/** Also takes files dropped on it. */
export function FilesRow({ project }: { project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [count, setCount] = useState('')
  const [over, setOver] = useState(false)
  const readOnly = isReadOnly(project)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    let live = true
    api.call('files.list', { projectId: project.id, limit: 1 }).then(
      (r) => live && !r.unchanged && setCount(text.files.howMany(r.total)),
      () => live && setCount(''),
    )
    return () => {
      live = false
    }
  }, [project.id, revision])

  const takes = (e: DragEvent) => {
    if (readOnly || !carriesFiles(e.nativeEvent)) return false
    e.preventDefault()
    return true
  }

  return (
    <Row
      to={filesRoute(project.id)}
      icon={<AinaIcon name="folder" />}
      name={text.files.title}
      count={count}
      aria-label={text.files.openFor(project.name)}
      aria-description={count}
      data-drop={over || undefined}
      onPointerEnter={(e) => e.pointerType !== 'touch' && approachFiles(project.id)}
      onPointerLeave={passBy}
      onDragOver={(e) => {
        if (!takes(e)) return
        e.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        if (!takes(e)) return
        setOver(false)
        void readDrop(e.dataTransfer, '').then((picked) => {
          if (picked.length) addUploads(project.id, picked)
          else notify(text.files.upload.nothing)
        })
      }}
    />
  )
}

/** A project without any does not mention them. */
export function AutomationRow({ project }: { project: Project }) {
  const revision = useWorkspace((s) => s.revision)
  const [count, setCount] = useState<string | null>(null)
  const may = can(project, 'develop') && !isReadOnly(project)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    if (!may) return setCount(null)
    let live = true
    api.call('automation.list', { projectId: project.id }).then(
      ({ triggers }) => {
        // One that someone switched off is as they want it.
        const off = (t: (typeof triggers)[number]) =>
          t.paused === 'person' || t.paused === 'agent' || t.standing?.code === 'project_paused'
        const stuck = triggers.filter((t) => !off(t) && (t.standing || t.lastRun?.state === 'failed')).length
        if (live) setCount(triggers.length ? text.automation.card(triggers.length, stuck) : null)
      },
      () => live && setCount(null),
    )
    return () => {
      live = false
    }
  }, [project.id, revision, may])

  if (count === null) return null
  return (
    <Row to={automationRoute(project.id)} icon={<AinaIcon name="bolt" />} name={text.automation.title} count={count} />
  )
}
