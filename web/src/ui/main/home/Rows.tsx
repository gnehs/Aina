import { AinaIcon } from '@aina/ui'
import { type ComponentProps, type DragEvent, type ReactNode, useCallback, useEffect, useState } from 'react'
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import { can, isReadOnly, type Project, type ProjectId, type Tool } from '../../../domain'
import { notify } from '../../../state/feedback'
import { useTools } from '../../../state/offered'
import { projectSettingsPath } from '../../../state/projectSettings'
import {
  automationRoute,
  calendarRoute,
  filesRoute,
  hrefOf,
  navigate,
  openProjectSettings,
  type Route,
  toolRoute,
} from '../../../state/router'
import { type ToolNow, useToolsNow } from '../../../state/tools'
import { addUploads } from '../../../state/uploads'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { isShown } from '../../calendar/choices'
import { hidden, useHidden } from '../../calendar/useHidden'
import { carriesFiles, readDrop } from '../../files/drop'
import { ToolIcon } from '../../icons'
import { approachFiles, approachTool, passBy } from '../../kinds/ahead'
import { dayNumber, dayOf, today } from '../../kinds/database/dates'
import { AgentAvatar } from '../../parts'
import { useAfterPasswords } from '../../passwords/useAfterPasswords'
import { sectionsFor } from '../../project-settings/sections'

const lastSaid = new Map<string, string>()

/** How much a row says there is. Coming back it says what it did last, while that is asked again. */
function useCount(row: string, projectId: ProjectId) {
  const key = `${row} ${projectId}`
  const [count, setCount] = useState(() => lastSaid.get(key) ?? '')
  const say = useCallback(
    (said: string) => {
      lastSaid.set(key, said)
      setCount(said)
    },
    [key],
  )
  return [count, say] as const
}

/** The way to what a project has besides its pages, with how much there is once that is known. */
function Row({ to, ...row }: { to: Route } & Omit<ComponentProps<typeof RowLink>, 'href' | 'open'>) {
  return <RowLink {...row} href={hrefOf(to)} open={() => navigate(to)} />
}

function RowLink({
  href,
  open,
  icon,
  name,
  count,
  who,
  needs,
  ...link
}: {
  href: string
  open: () => void
  icon: ReactNode
  name: string
  count: string
  /** Beside the count: whose agent it speaks of. */
  who?: ReactNode
  /** The count says what waits for the person. */
  needs?: boolean
} & ComponentProps<'a'>) {
  return (
    <a
      {...link}
      className="home-row"
      href={href}
      onClick={(e) => {
        e.preventDefault()
        open()
      }}
    >
      {icon}
      <span className="home-row-name">{name}</span>
      <span className="home-row-count" data-needs={needs || undefined}>
        {who}
        {count}
      </span>
      <AinaIcon name="alt-arrow-right" />
    </a>
  )
}

/** The terminal and the browser, for whoever can open them, with who is at work in each. */
export function ToolRows({ project }: { project: Project }) {
  const tools = useTools(project)
  const now = useToolsNow(project.id, tools)
  return tools.map((tool) => (
    <ToolRow key={tool} project={project} tool={tool} now={now.find((n) => n.tool === tool)} />
  ))
}

function ToolRow({ project, tool, now }: { project: Project; tool: Tool; now: ToolNow | undefined }) {
  const said = !now ? '' : now.who ? text.sidebar.doing(now.who.name, now.badge) : now.badge
  return (
    <Row
      to={toolRoute(project.id, tool)}
      icon={<ToolIcon tool={tool} />}
      name={text[tool].label}
      count={said}
      who={now?.who ? <AgentAvatar agent={now.who} size={20} beside /> : null}
      needs={now?.is === 'needs'}
      aria-label={text[tool].openFor(project.name)}
      aria-description={said}
      onPointerEnter={(e) => e.pointerType !== 'touch' && approachTool(tool)}
      onPointerLeave={passBy}
    />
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
      () => live && say(''),
    )
    return () => {
      live = false
    }
  }, [project.id, clock, again])
  const [count, say] = useCount('calendar', project.id)
  useEffect(() => {
    if (!read) return
    if (!('events' in read)) return say('')
    const shown = new Set(
      read.sources.filter((s) => isShown({ projectId: read.projectId, nodeId: s.nodeId }, off)).map((s) => s.tableId),
    )
    const n = read.events.filter((e) => shown.has(e.tableId)).length
    say(n ? text.calendar.soon(n) : '')
  }, [read, off, say])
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
  const [count, setCount] = useCount('files', project.id)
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

/** For whoever may add one, also while there are none. */
export function AutomationRow({ project }: { project: Project }) {
  return can(project, 'develop') && !isReadOnly(project) ? <Automations projectId={project.id} /> : null
}

function Automations({ projectId }: { projectId: ProjectId }) {
  const revision = useWorkspace((s) => s.revision)
  const [count, setCount] = useCount('automation', projectId)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision means something was written
  useEffect(() => {
    let live = true
    api.call('automation.list', { projectId }).then(
      ({ triggers }) => {
        // One that someone switched off is as they want it.
        const off = (t: (typeof triggers)[number]) =>
          t.paused === 'person' || t.paused === 'agent' || t.standing?.code === 'project_paused'
        const stuck = triggers.filter((t) => !off(t) && (t.standing || t.lastRun?.state === 'failed')).length
        if (live) setCount(triggers.length ? text.automation.card(triggers.length, stuck) : text.automation.empty)
      },
      () => live && setCount(''),
    )
    return () => {
      live = false
    }
  }, [projectId, revision])

  return (
    <Row to={automationRoute(projectId)} icon={<AinaIcon name="bolt" />} name={text.automation.title} count={count} />
  )
}

/** For whoever has it among the project's settings, which it opens over this page. */
export function PasswordsRow({ project }: { project: Project }) {
  return sectionsFor(project).includes('passwords') ? <Passwords projectId={project.id} /> : null
}

function Passwords({ projectId }: { projectId: ProjectId }) {
  const [count, setCount] = useCount('passwords', projectId)
  const [again, setAgain] = useState(0)
  useAfterPasswords(useCallback(() => setAgain((n) => n + 1), []))

  // biome-ignore lint/correctness/useExhaustiveDependencies: what is in it may have changed while it was open
  useEffect(() => {
    let live = true
    api.call('secrets.of_project', { projectId }).then(
      (r) => live && setCount(text.secrets.howMany((r.manages ? r.secrets : r.names).length)),
      () => live && setCount(''),
    )
    return () => {
      live = false
    }
  }, [projectId, again])

  const at = { projectId, section: 'passwords' } as const
  return (
    <RowLink
      href={projectSettingsPath(at)}
      open={() => openProjectSettings(at)}
      icon={<AinaIcon name="lock-keyhole" />}
      name={text.secrets.title}
      count={count}
    />
  )
}
