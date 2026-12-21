import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command"
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog"
import { FolderPlus, Plus, Search } from "lucide-react"
import { useEffect, useMemo } from "react"
import { isReadOnly, NODE_KINDS, type NodeKind, type Project } from "../domain"
import { t } from "../i18n/zh-TW"
import { navigate } from "../state/router"
import { useWorkspace, workspace } from "../state/workspace"
import { kindIcon } from "./icons"
import { setPanel, usePanel } from "./overlays"

export function CommandPalette({ project }: { project: Project | undefined }) {
  const open = usePanel("palette")
  const projects = useWorkspace((s) => s.projects)
  const nodes = useWorkspace((s) => s.nodes)
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        setPanel("palette", true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const run = async (value: string) => {
    setPanel("palette", false)
    setPanel("drawer", false)
    const [kind, id] = value.split("|") as [string, string]
    if (kind === "node") navigate({ name: "node", id: id as never })
    else if (kind === "project") navigate({ name: "project", id: id as never })
    else if (kind === "new-project") setPanel("newProject", true)
    else if (kind === "new-node" && project) {
      const created = await workspace.createNode(project.id, null, id as NodeKind)
      if (created) {
        navigate({ name: "node", id: created.id })
        workspace.startRename(created.id, "title")
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => setPanel("palette", o)}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog palette" initialFocus="auto">
        <DialogTitle className="visually-hidden">{t.palette.title}</DialogTitle>
        <Command onAction={(v) => void run(v)} className="command" loop>
          <div className="command-search">
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <CommandInput className="command-input" aria-label={t.palette.input} placeholder={t.palette.input} />
          </div>
          <CommandEmpty className="command-empty">{t.palette.empty}</CommandEmpty>
          <CommandList className="command-list">
            <CommandGroup className="command-group">
              <CommandGroupLabel className="command-group-label">{t.palette.jump}</CommandGroupLabel>
              {nodes
                .filter((n) => !n.id.startsWith("tmp-"))
                .map((n) => {
                  const p = projectById.get(n.projectId)
                  return (
                    <CommandItem
                      key={n.id}
                      value={`node|${n.id}`}
                      label={n.name}
                      keywords={[p?.name ?? "", t.kindName[n.kind]]}
                      className="command-item"
                    >
                      <span className="command-emoji" aria-hidden="true">
                        {n.emoji}
                      </span>
                      <span className="command-text">{n.name}</span>
                      <span className="command-hint">
                        {p?.emoji} {p?.name}
                      </span>
                    </CommandItem>
                  )
                })}
            </CommandGroup>
            <CommandGroup className="command-group">
              <CommandGroupLabel className="command-group-label">{t.palette.projects}</CommandGroupLabel>
              {projects.map((p) => (
                <CommandItem key={p.id} value={`project|${p.id}`} label={p.name} className="command-item">
                  <span className="command-emoji" aria-hidden="true">
                    {p.emoji}
                  </span>
                  <span className="command-text">{p.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup className="command-group">
              <CommandGroupLabel className="command-group-label">{t.palette.create}</CommandGroupLabel>
              <CommandItem value="new-project|" label={t.palette.newProject} keywords={["new", "project", "新增"]} className="command-item">
                <FolderPlus className="command-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span className="command-text">{t.palette.newProject}</span>
              </CommandItem>
              {project && !isReadOnly(project)
                ? NODE_KINDS.map((kind) => {
                    const Icon = kindIcon[kind]
                    const label = t.palette.newNode(t.kindName[kind], project.name)
                    return (
                      <CommandItem key={kind} value={`new-node|${kind}`} label={label} keywords={["新增", "建立"]} className="command-item">
                        <Plus className="command-icon" size={14} strokeWidth={2} aria-hidden="true" />
                        <Icon className="command-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
                        <span className="command-text">{label}</span>
                      </CommandItem>
                    )
                  })
                : null}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
