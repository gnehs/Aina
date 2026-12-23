import { Button } from '@aina/ui'
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { ArrowLeft, History, X } from 'lucide-react'
import { useState } from 'react'
import { canSeeHistory, isRestorable, type Project } from '../domain'
import { useWorkspace } from '../state/workspace'
import { text } from '../text'
import { useIsWide } from './hooks'
import { RecentChanges } from './main/RecentChanges'
import { type HistoryTarget, setPanel, useHistoryTarget, usePanel } from './overlays'
import { TimeMachine } from './TimeMachine'

/**
 * What changed in a node, a file or a project, and one step further in, the project's restore points. Neither is
 * needed day to day, so the only way here is the ⋯ menu.
 */
export default function HistoryPanel() {
  const target = useHistoryTarget()
  const project = useWorkspace((s) => s.projects.find((p) => p.id === target?.projectId))
  return target && project && canSeeHistory(project) ? (
    <Panel key={`${target.projectId} ${target.file?.id ?? target.nodeId}`} target={target} project={project} />
  ) : null
}

function Panel({ target: { nodeId, file }, project }: { target: HistoryTarget; project: Project }) {
  const open = usePanel('history')
  const side = useIsWide() ? 'right' : 'bottom'
  const [points, setPoints] = useState(false)
  // Each opening starts at the changes, however the last one ended.
  const [was, setWas] = useState(open)
  if (was !== open) {
    setWas(open)
    if (open) setPoints(false)
  }
  // Kept, since a new one is a reason to read again.
  const [row] = useState(() => file && { table: '_aina_files', key: [file.id] })
  const node = useWorkspace((s) => {
    const tree = s.trees[project.id]
    return tree?.status === 'ready' ? tree.nodes.find((n) => n.id === nodeId) : undefined
  })
  return (
    <Drawer open={open} onOpenChange={(o) => setPanel('history', o)} side={side}>
      <DrawerBackdrop className="drawer-backdrop" />
      <DrawerContent className="panel time-machine" data-side={side}>
        <div className="panel-head">
          <DrawerTitle className="panel-title">
            {points ? text.timeMachine.title : text.history.title}
            <span className="panel-subtitle">
              {points && !(node && isRestorable(node.kind))
                ? project.name
                : (file?.name ?? node?.title ?? project.name)}
            </span>
          </DrawerTitle>
          <DrawerClose className="aina-icon-button" aria-label={text.history.close}>
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </DrawerClose>
        </div>
        <div className="panel-body">
          <Button className="panel-step" variant="ghost" small onClick={() => setPoints(!points)}>
            {points ? (
              <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <History size={14} strokeWidth={1.75} aria-hidden="true" />
            )}
            {points ? text.history.back : text.history.toPoints}
          </Button>
          {points ? (
            <TimeMachine project={project} node={node && isRestorable(node.kind) ? node : null} />
          ) : (
            <RecentChanges project={project} nodeId={nodeId ?? undefined} row={row} />
          )}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
