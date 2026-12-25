/**
 * Dragging a project from one section of the sidebar to another. Each section is a tree of its own, whose
 * drag never leaves it, so this follows the same pointer over the whole sidebar and says where else the
 * project would land. Within its own section the tree does what it always did.
 */
import { useSyncExternalStore } from 'react'
import { type ProjectId, type SectionId, sectionOf } from '../../domain'
import { placeIn } from '../../state/sections'
import { getWorkspace, workspace } from '../../state/workspace'
import { type Area, type Block, type Landing, landingAt } from './section-drop'

export type ProjectDrag = {
  readonly project: ProjectId
  /** null while the pointer is over the project's own section, or over none. */
  readonly over: Landing | null
}

let drag: ProjectDrag | null = null
const listeners = new Set<() => void>()
const set = (next: ProjectDrag | null) => {
  if (JSON.stringify(next) === JSON.stringify(drag)) return
  drag = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getProjectDrag = () => drag
export function useProjectDrag<T>(select: (d: ProjectDrag | null) => T): T {
  return useSyncExternalStore(subscribe, () => select(drag))
}

const shown = (el: Element) => el.getClientRects().length > 0

/** The sections as they are on the screen now. */
function measure(sidebar: Element): Area[] {
  return [...sidebar.querySelectorAll<HTMLElement>('[data-drop-section]')].filter(shown).map((section) => {
    const blocks: Block[] = []
    for (const row of section.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
      if (!shown(row)) continue
      const { top, bottom } = row.getBoundingClientRect()
      const key = row.dataset.rowKey ?? ''
      const open = blocks.at(-1)
      if (row.getAttribute('aria-level') === '1') blocks.push({ id: key.slice(2), top, bottom, key, last: key })
      else if (open) blocks[blocks.length - 1] = { ...open, bottom, last: key }
    }
    const { top, bottom } = section.getBoundingClientRect()
    return { section: section.dataset.dropSection ?? '', top, bottom, blocks }
  })
}

/** The space above a section (`.sidebar-section` in styles/index.css). */
const GAP = 14

/** Follows one drag of `project`, from when its tree picks it up until the function returned is called. */
export function followProject(project: ProjectId, sidebar: Element): () => void {
  const moving = getWorkspace().projects.find((p) => p.id === project)
  if (!moving) return () => undefined
  const from = moving.sectionId ?? sectionOf(moving)
  const allowed = new Set<string>([sectionOf(moving), ...getWorkspace().sections.map((s) => s.id)])
  let point: { x: number; y: number } | null = null
  set({ project, over: null })

  const landing = (): Landing | null => {
    if (!point) return null
    const box = sidebar.getBoundingClientRect()
    if (point.x < box.left || point.x > box.right) return null
    return landingAt(measure(sidebar), from, allowed, point.y, GAP)
  }
  const look = () => {
    if (drag) set({ project, over: landing() })
  }
  const moved = (e: PointerEvent) => {
    point = { x: e.clientX, y: e.clientY }
    look()
  }
  /** Before the tree's own end of the drag, which asks whether the project has gone elsewhere. */
  const dropped = (e: PointerEvent) => {
    moved(e)
    const over = drag?.over
    if (!over?.section) return
    const section = over.section === 'mine' || over.section === 'shared' ? null : (over.section as SectionId)
    const { projects } = getWorkspace()
    const members = projects
      .filter((p) => (section ? p.sectionId === section : !p.sectionId && sectionOf(p) === over.section))
      .map((p) => p.id)
    const after = placeIn(projects, project, members, over.before as ProjectId | null)
    // Once the tree is done with the drag, so its row does not leave from under it.
    setTimeout(() => void workspace.moveProject(project, after, section))
  }
  const stop = () => {
    window.removeEventListener('pointermove', moved, true)
    window.removeEventListener('pointerup', dropped, true)
    window.removeEventListener('pointercancel', cancel, true)
    window.removeEventListener('keydown', escaped, true)
    window.removeEventListener('blur', cancel)
    document.removeEventListener('scroll', look, true)
  }
  const cancel = () => {
    stop()
    set({ project, over: null })
  }
  const escaped = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cancel()
  }
  window.addEventListener('pointermove', moved, true)
  window.addEventListener('pointerup', dropped, true)
  window.addEventListener('pointercancel', cancel, true)
  window.addEventListener('keydown', escaped, true)
  window.addEventListener('blur', cancel)
  document.addEventListener('scroll', look, true)
  return () => {
    stop()
    set(null)
  }
}
