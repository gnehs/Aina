import { AinaIcon } from '@aina/ui'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { useRef } from 'react'
import { ancestorsOf, type NodeId, nodeKey, type Project } from '../../domain'
import { useNewDrafts } from '../../state/drafts'
import { useNoticeMark } from '../../state/notices'
import type { Route } from '../../state/router'
import { getWorkspace, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { ProjectIcon } from '../icons'
import { hasArrived, hasLeft, setPanel, usePanel } from '../overlays'
import { Sidebar } from './Sidebar'

/** Opens the branches above the page on screen, so that the list has a row to show it by. */
function unfoldTo(route: Route) {
  if (route.name !== 'node') return
  const tree = getWorkspace().trees[route.projectId]
  if (tree?.status !== 'ready') return
  for (const above of ancestorsOf(tree.nodes, route.nodeId as NodeId)) workspace.expand(nodeKey(above.id))
}

/**
 * The project's name in the title bar while the sidebar is put away: it opens the sidebar's own list under
 * itself. Without a project it is the only way to the list, so it says what it is for.
 */
export function Switcher({ route, project }: { route: Route; project?: Project }) {
  const me = useWorkspace((s) => s.me?.id)
  const newDrafts =
    useNewDrafts(
      me,
      useWorkspace((s) => s.projects),
    ).size > 0
  const mark = useNoticeMark()
  const open = usePanel('drawer')
  const panel = useRef<HTMLDivElement>(null)

  /** The row of the page on screen, brought into view; the search field where there is none. */
  const landing = () => {
    const row = panel.current?.querySelector<HTMLElement>('[data-row-key][data-current]')
    row?.scrollIntoView({ block: 'nearest' })
    return row ?? panel.current?.querySelector<HTMLElement>('.sidebar-search')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        // The icon picker is opened from a row here but lives in the shell, so to the panel it is elsewhere.
        const to = details.event?.target
        if (!next && to instanceof Element && to.closest('.icon-picker')) return details.cancel()
        if (next) unfoldTo(route)
        setPanel('drawer', next)
      }}
      onOpenChangeComplete={(next) => (next ? hasArrived() : hasLeft('drawer'))}
    >
      <PopoverTrigger
        className="crumb-switch"
        aria-label={
          project
            ? (mark ? text.notices.switcher[mark] : newDrafts ? text.sidebar.switcherWithNew : text.sidebar.switcher)(
                project.name,
              )
            : text.sidebar.switch
        }
      >
        {project ? <ProjectIcon project={project} size={14} /> : null}
        <span className="crumb-name">{project ? project.name : text.sidebar.switch}</span>
        <AinaIcon name="alt-arrow-down" />
        {mark || newDrafts ? <span className="new-dot" aria-hidden="true" /> : null}
      </PopoverTrigger>
      <PopoverContent ref={panel} className="aina-popover switcher" align="start" sideOffset={4} initialFocus={landing}>
        <PopoverTitle className="visually-hidden">{text.sidebar.label}</PopoverTitle>
        <Sidebar route={route} />
      </PopoverContent>
    </Popover>
  )
}
