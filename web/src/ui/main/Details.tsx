import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { History, MoreHorizontal, PanelRight, X } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { canSeeHistory, isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { text } from '../../text'
import { useIsWide, useMediaQuery } from '../hooks'
import { iconOfKind, NodeIcon } from '../icons'
import { detailsLeft, emojiPicker, leaveDetails, rowMenu, setPanel, setPinned, usePanel, usePinned } from '../overlays'
import { nodeKey } from '../sidebar/rows'
import { RecentChanges } from './RecentChanges'

const ID = 'node-details'

/**
 * Everything about a node that is not its content: kind, icon, menu, changes. With room it is
 * a column beside the content, and whether it is open is remembered; otherwise it is a drawer.
 */
function useDetails() {
  const beside = useMediaQuery('(min-width: 1100px)')
  const pinned = usePinned()
  const drawer = usePanel('details')
  return beside
    ? { beside, open: pinned, setOpen: setPinned }
    : { beside, open: drawer, setOpen: (o: boolean) => setPanel('details', o) }
}

export function DetailsButton() {
  const { open, setOpen } = useDetails()
  return (
    <Tooltip>
      <TooltipTrigger
        className="button ghost titlebar-action"
        aria-label={text.details.title}
        aria-expanded={open}
        aria-controls={open ? ID : undefined}
        data-open={open || undefined}
        onClick={() => setOpen(!open)}
      >
        <PanelRight size={16} strokeWidth={1.75} aria-hidden="true" />
        <span className="label-wide">{text.details.title}</span>
      </TooltipTrigger>
      <TooltipContent className="tooltip" side="bottom">
        {text.details.hint}
      </TooltipContent>
    </Tooltip>
  )
}

export function Details({ node, project }: { node: TreeNode; project: Project }) {
  const { beside, open, setOpen } = useDetails()
  const wide = useIsWide()

  useEffect(() => () => setPanel('details', false), [])

  const buttons = (
    <div className="panel-buttons">
      {isReadOnly(project) ? null : (
        <MenuTrigger
          controller={rowMenu}
          payload={{ key: nodeKey(node.id), mode: 'page' }}
          className="icon-button"
          aria-label={text.nodeMenu.actions(node.title)}
        >
          <MoreHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />
        </MenuTrigger>
      )}
      <button type="button" className="icon-button" aria-label={text.details.close} onClick={() => setOpen(false)}>
        <X size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  )
  if (beside) {
    return open ? (
      <aside id={ID} className="details" aria-labelledby="details-title">
        <div className="panel-head">
          <h2 id="details-title" className="panel-title">
            {text.details.title}
          </h2>
          {buttons}
        </div>
        <DetailsBody node={node} project={project} />
      </aside>
    ) : null
  }
  const side = wide ? 'right' : 'bottom'
  return (
    <Drawer open={open} onOpenChange={setOpen} onOpenChangeComplete={(o) => !o && detailsLeft()} side={side}>
      <DrawerBackdrop className="drawer-backdrop" />
      <DrawerContent id={ID} className="panel" data-side={side}>
        <div className="panel-head">
          <DrawerTitle className="panel-title">{text.details.title}</DrawerTitle>
          {buttons}
        </div>
        <DetailsBody node={node} project={project} />
      </DrawerContent>
    </Drawer>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="details-field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function TimeMachineButton() {
  return (
    <button
      type="button"
      className="button ghost small"
      aria-description={text.main.timeMachineHint}
      onClick={() => leaveDetails(() => setPanel('timeMachine', true))}
    >
      <History size={14} strokeWidth={1.75} aria-hidden="true" />
      {text.main.timeMachine}
    </button>
  )
}

function DetailsBody({ node, project }: { node: TreeNode; project: Project }) {
  const KindIcon = iconOfKind(node.kind)
  return (
    <div className="panel-body details-body">
      <dl className="details-fields">
        <Field label={text.details.kind}>
          <span className="kind-chip">
            <KindIcon size={14} strokeWidth={1.75} aria-hidden="true" />
            {isNodeKind(node.kind) ? text.kindName[node.kind] : text.unknownKind}
          </span>
        </Field>
        {isReadOnly(project) ? null : (
          <Field label={text.details.icon}>
            <button
              type="button"
              className="button ghost small"
              disabled={node.pending}
              onClick={(e) => void emojiPicker.open({ payload: { id: node.id }, anchor: e.currentTarget })}
            >
              <NodeIcon kind={node.kind} icon={node.icon} size={16} />
              {text.nodeMenu.changeIcon}
            </button>
          </Field>
        )}
      </dl>
      {canSeeHistory(project) ? (
        <RecentChanges project={project} nodeId={node.id} aside={<TimeMachineButton />} />
      ) : null}
    </div>
  )
}
