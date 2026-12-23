import { Button, IconButton } from '@aina/ui'
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { MoreHorizontal, PanelRight, X } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { canSeeHistory, isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { text } from '../../text'
import { useIsWide, useMediaQuery } from '../hooks'
import { iconOfKind, NodeIcon } from '../icons'
import { ImportSource } from '../import/ImportSource'
import { kindDetails } from '../kinds/registry'
import { OnDemand } from '../OnDemand'
import { canExport, detailsLeft, iconPicker, rowMenu, setPanel, setPinned, usePanel, usePinned } from '../overlays'
import { nodeKey } from '../sidebar/rows'

const ID = 'node-details'

/**
 * Everything about a node that is not its content: kind, icon, menu. With room it is
 * a column beside the content, and whether it is open is remembered; otherwise it is a drawer.
 */
export function useDetails() {
  const beside = useMediaQuery('(min-width: 1100px)')
  const pinned = usePinned()
  const drawer = usePanel('details')
  return beside
    ? { beside, open: pinned, setOpen: setPinned }
    : { beside, open: drawer, setOpen: (o: boolean) => setPanel('details', o) }
}

export function DetailsButton({ hint = text.details.hint }: { hint?: string }) {
  const { open, setOpen } = useDetails()
  return (
    <Tooltip>
      <TooltipTrigger
        className="aina-button titlebar-action"
        data-variant="ghost"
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
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

/** The shell around details: a column or a drawer, with a title, what can be done, and a close button. */
export function DetailsPanel({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const { beside, open, setOpen } = useDetails()
  const wide = useIsWide()

  useEffect(() => () => setPanel('details', false), [])

  const buttons = (
    <div className="panel-buttons">
      {actions}
      <IconButton label={text.details.close} onClick={() => setOpen(false)}>
        <X size={18} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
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
        <div className="panel-body details-body">{children}</div>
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
        <div className="panel-body details-body">{children}</div>
      </DrawerContent>
    </Drawer>
  )
}

export function Details({ node, project }: { node: TreeNode; project: Project }) {
  const more = isNodeKind(node.kind) ? kindDetails[node.kind] : undefined
  return (
    <DetailsPanel
      actions={
        canSeeHistory(project) || canExport(node.kind) ? (
          <MenuTrigger
            controller={rowMenu}
            payload={{ key: nodeKey(node.id), mode: 'page' }}
            className="aina-icon-button"
            aria-label={text.nodeMenu.actions(node.title)}
          >
            <MoreHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />
          </MenuTrigger>
        ) : null
      }
    >
      <DetailsBody node={node} project={project} />
      {more ? <OnDemand of={more} fallback={null} quiet /> : null}
    </DetailsPanel>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="details-field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function DetailsBody({ node, project }: { node: TreeNode; project: Project }) {
  const KindIcon = iconOfKind(node.kind)
  return (
    <dl className="details-fields">
      <Field label={text.details.kind}>
        <span className="kind-chip">
          <KindIcon size={14} strokeWidth={1.75} aria-hidden="true" />
          {isNodeKind(node.kind) ? text.kindName[node.kind] : text.unknownKind}
        </span>
      </Field>
      <ImportSource node={node} project={project} />
      {isReadOnly(project) ? null : (
        <Field label={text.details.icon}>
          <Button
            variant="ghost"
            small
            disabled={node.pending}
            onClick={(e) =>
              void iconPicker.open({ payload: { id: node.id, icon: node.icon }, anchor: e.currentTarget })
            }
          >
            <NodeIcon kind={node.kind} icon={node.icon} size={16} />
            {text.nodeMenu.changeIcon}
          </Button>
        </Field>
      )}
    </dl>
  )
}
