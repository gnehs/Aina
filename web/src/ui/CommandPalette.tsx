import { AinaIcon, Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
import { Command, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { DialogBackdrop, DialogTitle } from '@ui-sdk/react/dialog'
import { type ReactNode, useEffect, useState } from 'react'
import { api } from '../api/client'
import { failureOf } from '../api/failure'
import {
  can,
  canSeeHistory,
  isReadOnly,
  NODE_KINDS,
  type NodeId,
  type NodeKind,
  nodeKey,
  type Project,
  type ProjectId,
  type SearchHit,
  type Tool,
  type TreeNode,
} from '../domain'
import { recallPages } from '../state/lastView'
import { useTools } from '../state/offered'
import {
  allCalendarRoute,
  automationRoute,
  calendarRoute,
  changesRoute,
  filesRoute,
  isServerSection,
  navigate,
  openProjectSettings,
  openSettings,
  projectOfRoute,
  type SettingsSection,
  settingsPaths,
  toolRoute,
  useRoute,
} from '../state/router'
import { nodeById, useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { FileIcon } from './files/fileIcon'
import { reveal } from './files/reveal'
import { fileKey } from './files/rows'
import { useTryAgain } from './hooks'
import { iconOfKind, NodeIcon, ProjectIcon, ToolIcon } from './icons'
import { openHistory, setPanel, usePanel } from './overlays'
import { SearchIcon } from './parts'

/** Opens a file in its own folder. When it is gone meanwhile, the library says so. */
async function openFile(projectId: ProjectId, fileId: string) {
  const folder = await api.call('files.get', { projectId, fileId }).then(
    (r) => r.file.folder,
    () => '',
  )
  navigate(filesRoute(projectId, folder, { fileId }))
  reveal({ projectId, key: fileKey(fileId) })
}

/** `why` is set when the search did not get an answer, which is not the same as finding nothing. */
type SearchState = { query: string; hits: SearchHit[] | null; why?: string }

const whyNot = (error: unknown) => {
  const f = failureOf(error)
  return f.code === 'network' ? text.palette.unreachable : f.message
}

type Place = { readonly value: string; readonly label: string; readonly hint?: string; readonly icon: ReactNode }

/** Where a project has more than pages. */
const placesIn = (project: Project, tools: readonly Tool[]): readonly Place[] => [
  { value: 'calendar|', label: text.calendar.title, hint: project.name, icon: <AinaIcon name="calendar" /> },
  { value: 'files|', label: text.files.title, hint: project.name, icon: <AinaIcon name="folder" /> },
  ...tools.map((tool) => ({
    value: `tool|${tool}`,
    label: text[tool].label,
    hint: project.name,
    icon: <ToolIcon tool={tool} />,
  })),
  ...(can(project, 'develop')
    ? [{ value: 'automation|', label: text.automation.title, hint: project.name, icon: <AinaIcon name="bolt" /> }]
    : []),
  ...(canSeeHistory(project)
    ? [{ value: 'history|', label: text.history.title, hint: project.name, icon: <AinaIcon name="history" /> }]
    : []),
  { value: 'share|', label: text.share.open, hint: project.name, icon: <AinaIcon name="users-group-rounded" /> },
  {
    value: 'project-settings|',
    label: text.projectSettings.palette,
    hint: project.name,
    icon: <AinaIcon name="settings" />,
  },
]

/** The home page and what changed, which are in no project. */
const everywhere: readonly Place[] = [
  { value: 'home|', label: text.home.title, hint: text.calendar.allProjects, icon: <AinaIcon name="home-2" /> },
  {
    value: 'changes|',
    label: text.notices.changes,
    hint: text.calendar.allProjects,
    icon: <AinaIcon name="history" />,
  },
]

const allCalendar: Place = {
  value: 'all-calendar|',
  label: text.calendar.title,
  hint: text.calendar.allProjects,
  icon: <AinaIcon name="calendar" />,
}

const sections = Object.keys(settingsPaths) as SettingsSection[]
const settingsPlace = (s: SettingsSection): Place => ({
  value: `settings|${s}`,
  label: text.palette.settings(text.settings.section[s]),
  icon: <AinaIcon name="settings" />,
})

/** What one character is looked for in: the names already here. The server's index starts at two. */
const NAMED = 8
const RECENT = 5

/** Search needs two characters: the index is built from pairs of characters. */
const MIN_QUERY = 2

/**
 * Part of the shell, not a chunk of its own: the keys right after ⌘K have to land in its field, and until the
 * code came they went into the page behind it.
 */
export function CommandPalette() {
  const open = usePanel('palette')
  const route = useRoute()
  const projects = useWorkspace((s) => s.projects)
  const trees = useWorkspace((s) => s.trees)
  const project = projects.find((p) => p.id === projectOfRoute(route))
  const me = useWorkspace((s) => s.me)
  const tools = useTools(project)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<SearchState>({ query: '', hits: [] })
  const [tries, setTries] = useState(0)
  const again = () => setTries((n) => n + 1)
  useTryAgain(open && search.why !== undefined, again)
  const q = query.trim()

  useEffect(() => {
    if (q.length < MIN_QUERY) {
      setSearch({ query: q, hits: [] })
      return
    }
    void tries
    let live = true
    setSearch((s) => (s.query === q ? s : { query: q, hits: null }))
    const timer = setTimeout(() => {
      api.call('search.query', { query: q, limit: 20 }).then(
        (r) => live && setSearch({ query: q, hits: r.hits }),
        (error) => live && setSearch({ query: q, hits: [], why: whyNot(error) }),
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, tries])

  useEffect(() => {
    const wanted = new Set((search.hits ?? []).map((h) => h.projectId as ProjectId))
    for (const id of wanted) void workspace.ensureTree(id)
  }, [search.hits])

  useEffect(() => {
    if (!open) return setQuery('')
    // The names of the pages opened last are in the trees of their projects, those that are still here.
    for (const [id] of me ? recallPages(me.id) : [])
      if (projects.some((p) => p.id === id)) void workspace.ensureTree(id)
  }, [open, me, projects])

  const run = async (value: string) => {
    setPanel('palette', false)
    setPanel('drawer', false)
    const [kind = '', a = '', b = ''] = value.split('|')
    if (kind === 'node') navigate({ name: 'node', projectId: a as ProjectId, nodeId: b as NodeId })
    else if (kind === 'block') {
      const [blockId = '', tableId] = value.split('|').slice(3)
      workspace.jumpTo(a as ProjectId, b as NodeId, blockId, tableId || undefined)
    } else if (kind === 'all-calendar') navigate(allCalendarRoute)
    else if (kind === 'home') navigate({ name: 'home' })
    else if (kind === 'changes') navigate(changesRoute)
    else if (kind === 'file') await openFile(a as ProjectId, b)
    else if (kind === 'project') navigate({ name: 'project', projectId: a as ProjectId })
    else if (kind === 'new-project') setPanel('newProject', true)
    else if (kind === 'new-node' && project) {
      const created = await workspace.createNode(project.id, null, a as NodeKind)
      if (created) {
        navigate({ name: 'node', projectId: project.id, nodeId: created })
        workspace.startRename(nodeKey(created), 'title', true)
      }
    } else if (kind === 'settings') openSettings(a as SettingsSection)
    else if (!project) return
    else if (kind === 'files') navigate(filesRoute(project.id))
    else if (kind === 'tool') navigate(toolRoute(project.id, a as Tool))
    else if (kind === 'calendar') navigate(calendarRoute(project.id))
    else if (kind === 'automation') navigate(automationRoute(project.id))
    else if (kind === 'history') openHistory({ projectId: project.id, nodeId: null })
    else if (kind === 'share') openProjectSettings({ projectId: project.id, section: 'members' })
    else if (kind === 'project-settings') openProjectSettings({ projectId: project.id, section: 'general' })
  }

  const matches = (label: string) => !q || label.toLowerCase().includes(q.toLowerCase())
  const at = route.name === 'node' ? route.nodeId : null
  const named: readonly TreeNode[] = q
    ? q.length < MIN_QUERY
      ? Object.values(trees)
          .flatMap((t) => (t.status === 'ready' ? t.nodes : []))
          .filter((n) => matches(n.title))
          .slice(0, NAMED)
      : []
    : (me ? recallPages(me.id) : []).flatMap(([, id]) => (id === at ? [] : (nodeById(id) ?? []))).slice(0, RECENT)
  const places = [
    ...(project ? placesIn(project, tools) : []),
    ...everywhere,
    allCalendar,
    ...sections.filter((s) => (q || s === 'profile') && (!isServerSection(s) || me?.isAdmin)).map(settingsPlace),
  ].filter((p) => matches(p.label))
  const shownProjects = projects.filter((p) => matches(p.name))
  const createItems = [
    { value: 'new-project|', label: text.palette.newProject, kind: null },
    ...(project && !isReadOnly(project)
      ? NODE_KINDS.map((kind) => ({
          value: `new-node|${kind}`,
          label: text.palette.newNode(text.kindName[kind], project.name),
          kind,
        }))
      : []),
  ].filter((c) => matches(c.label))
  const all = search.hits ?? []
  const hits = all.filter((h) => !h.match)
  const files = all.flatMap((h) => {
    const fileId = h.match?.table === '_aina_files' ? h.match.key[0] : null
    return typeof fileId === 'string' ? [{ ...h, fileId }] : []
  })
  const passages = all.flatMap((h) => {
    const blockId = h.match?.key[1]
    return h.match && typeof blockId === 'string'
      ? [{ ...h, blockId, snippet: h.match.snippet, within: h.match.within }]
      : []
  })
  const nothing =
    q.length >= MIN_QUERY &&
    search.hits !== null &&
    !search.why &&
    !all.length &&
    !shownProjects.length &&
    !places.length &&
    !createItems.length

  return (
    <SheetDialog open={open} onOpenChange={(o) => setPanel('palette', o)}>
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent className="aina-dialog palette" initialFocus="auto">
        <DialogTitle className="visually-hidden">{text.palette.title}</DialogTitle>
        <Command
          onAction={(v) => void run(v)}
          className="command"
          loop
          filter={false}
          query={query}
          onQueryChange={setQuery}
        >
          <div className="command-search">
            <SearchIcon />
            <CommandInput
              className="command-input"
              {...noAutofill}
              aria-label={text.palette.input}
              placeholder={text.palette.input}
            />
          </div>
          <p className="command-status" role="status">
            {q.length > 0 && q.length < MIN_QUERY
              ? text.palette.tooShort
              : search.hits === null
                ? text.palette.searching
                : (search.why ?? (nothing ? text.palette.empty(q) : ''))}
          </p>
          {search.why ? (
            <Button className="command-again" onClick={again}>
              {text.palette.again}
            </Button>
          ) : null}
          <CommandList className="command-list">
            {named.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">
                  {q ? text.palette.nodes : text.palette.recent}
                </CommandGroupLabel>
                {named.map((n) => (
                  <CommandItem
                    key={n.id}
                    value={`node|${n.projectId}|${n.id}`}
                    label={n.title}
                    className="command-item"
                  >
                    <NodeIcon kind={n.kind} icon={n.icon} />
                    <span className="command-text">{n.title}</span>
                    {/* The document of a row says which database it is in: many can have the same name. */}
                    <span className="command-hint">
                      {(n.row && n.parentId && nodeById(n.parentId)?.title) ||
                        projects.find((p) => p.id === n.projectId)?.name}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {hits.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.nodes}</CommandGroupLabel>
                {hits.map((h) => {
                  const tree = trees[h.projectId]
                  const known = tree?.status === 'ready' ? tree.nodes.find((n) => n.id === h.nodeId) : undefined
                  return (
                    <CommandItem
                      key={h.nodeId}
                      value={`node|${h.projectId}|${h.nodeId}`}
                      label={h.title}
                      className="command-item"
                    >
                      {known ? <NodeIcon kind={known.kind} icon={known.icon} /> : <span className="command-blank" />}
                      <span className="command-text">{h.title}</span>
                      <span className="command-hint">{h.database?.title ?? h.projectName}</span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ) : null}
            {files.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.files}</CommandGroupLabel>
                {files.map((h) => (
                  <CommandItem
                    key={h.fileId}
                    value={`file|${h.projectId}|${h.fileId}`}
                    label={h.title}
                    className="command-item"
                  >
                    <FileIcon family="other" size={16} />
                    <span className="command-text">{h.title}</span>
                    <span className="command-hint">{h.projectName}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {places.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.go}</CommandGroupLabel>
                {places.map((p) => (
                  <CommandItem key={p.value} value={p.value} label={p.label} className="command-item">
                    {p.icon}
                    <span className="command-text">{p.label}</span>
                    {p.hint ? <span className="command-hint">{p.hint}</span> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {shownProjects.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.projects}</CommandGroupLabel>
                {shownProjects.map((p) => (
                  <CommandItem key={p.id} value={`project|${p.id}`} label={p.name} className="command-item">
                    <ProjectIcon project={p} />
                    <span className="command-text">{p.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {passages.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.content}</CommandGroupLabel>
                {passages.map((h) => (
                  <CommandItem
                    key={`${h.nodeId}:${h.blockId}`}
                    value={`block|${h.projectId}|${h.nodeId}|${h.blockId}|${h.within?.id ?? ''}`}
                    label={h.snippet}
                    className="command-item command-passage"
                  >
                    <span className="command-text">
                      <span className="command-snippet">{h.snippet}</span>
                      <span className="command-hint">
                        {[
                          h.title,
                          h.within?.name === h.title ? undefined : h.within?.name,
                          h.database?.title,
                          h.projectName,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {createItems.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.create}</CommandGroupLabel>
                {createItems.map((c) => {
                  const Icon = c.kind && iconOfKind(c.kind)
                  return (
                    <CommandItem key={c.value} value={c.value} label={c.label} className="command-item">
                      {Icon ? <Icon size={16} /> : <AinaIcon name="add-folder" />}
                      <span className="command-text">{c.label}</span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </SheetContent>
    </SheetDialog>
  )
}
