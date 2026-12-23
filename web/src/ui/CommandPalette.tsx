import { Button } from '@aina/ui'
import { Command, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { FolderPlus, Plus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { failureOf } from '../api/failure'
import { isReadOnly, NODE_KINDS, type NodeId, type NodeKind, type ProjectId, type SearchHit } from '../domain'
import { filesRoute, navigate, useRoute } from '../state/router'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { FileIcon } from './files/fileIcon'
import { reveal } from './files/reveal'
import { fileKey } from './files/rows'
import { useTryAgain } from './hooks'
import { iconOfKind, NodeIcon, ProjectIcon } from './icons'
import { setPanel, usePanel } from './overlays'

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
  const project = route.name === 'home' ? undefined : projects.find((p) => p.id === route.projectId)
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
    if (!open) setQuery('')
  }, [open])

  const run = async (value: string) => {
    setPanel('palette', false)
    setPanel('drawer', false)
    const [kind = '', a = '', b = ''] = value.split('|')
    if (kind === 'node') navigate({ name: 'node', projectId: a as ProjectId, nodeId: b as NodeId })
    else if (kind === 'block') {
      const [blockId = '', tableId] = value.split('|').slice(3)
      workspace.jumpTo(a as ProjectId, b as NodeId, blockId, tableId || undefined)
    } else if (kind === 'file') await openFile(a as ProjectId, b)
    else if (kind === 'project') navigate({ name: 'project', projectId: a as ProjectId })
    else if (kind === 'new-project') setPanel('newProject', true)
    else if (kind === 'new-node' && project) {
      const created = await workspace.createNode(project.id, null, a as NodeKind)
      if (created) {
        navigate({ name: 'node', projectId: project.id, nodeId: created })
        workspace.startRename(created, 'title')
      }
    }
  }

  const matches = (label: string) => !q || label.toLowerCase().includes(q.toLowerCase())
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
    !createItems.length

  return (
    <Dialog open={open} onOpenChange={(o) => setPanel('palette', o)}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog palette" initialFocus="auto">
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
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <CommandInput className="command-input" aria-label={text.palette.input} placeholder={text.palette.input} />
          </div>
          <p className="command-status" role="status">
            {q.length === 1
              ? text.palette.tooShort
              : search.hits === null
                ? text.palette.searching
                : (search.why ?? (nothing ? text.palette.empty : ''))}
          </p>
          {search.why ? (
            <Button className="command-again" onClick={again}>
              {text.palette.again}
            </Button>
          ) : null}
          <CommandList className="command-list">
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
                      <span className="command-node-icon">
                        {known ? <NodeIcon kind={known.kind} icon={known.icon} /> : null}
                      </span>
                      <span className="command-text">{h.title}</span>
                      <span className="command-hint">{h.projectName}</span>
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
                    <span className="command-emoji">
                      <FileIcon family="other" size={16} />
                    </span>
                    <span className="command-text">{h.title}</span>
                    <span className="command-hint">{h.projectName}</span>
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
                        {[h.title, h.within?.name === h.title ? undefined : h.within?.name, h.projectName]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {shownProjects.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.projects}</CommandGroupLabel>
                {shownProjects.map((p) => (
                  <CommandItem key={p.id} value={`project|${p.id}`} label={p.name} className="command-item">
                    <span className="command-node-icon">
                      <ProjectIcon project={p} />
                    </span>
                    <span className="command-text">{p.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {createItems.length ? (
              <CommandGroup className="command-group">
                <CommandGroupLabel className="command-group-label">{text.palette.create}</CommandGroupLabel>
                {createItems.map((c) => {
                  const Icon = c.kind ? iconOfKind(c.kind) : FolderPlus
                  return (
                    <CommandItem key={c.value} value={c.value} label={c.label} className="command-item">
                      {c.kind ? <Plus className="command-icon" size={14} strokeWidth={2} aria-hidden="true" /> : null}
                      <Icon className="command-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
                      <span className="command-text">{c.label}</span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
