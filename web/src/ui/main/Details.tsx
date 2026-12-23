import { AinaIcon, Button, IconButton } from '@aina/ui'
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import { MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { type ReactNode, useEffect, useState } from 'react'
import { can, canSeeHistory, isNodeKind, isReadOnly, type Project, type TreeNode } from '../../domain'
import { text } from '../../text'
import { useIsWide, useMediaQuery } from '../hooks'
import { iconOfKind, NodeIcon } from '../icons'
import { ImportSource } from '../import/ImportSource'
import { kindDetails } from '../kinds/registry'
import { OnDemand } from '../OnDemand'
import {
  canExport,
  canLink,
  hasLeft,
  iconPicker,
  leaveDetails,
  openExport,
  openHistory,
  openLink,
  rowMenu,
  setPanel,
  setPinned,
  usePanel,
  usePinned,
} from '../overlays'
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
        <AinaIcon name="panel-right" />
        <span className="label-wide">{text.details.title}</span>
      </TooltipTrigger>
      <TooltipContent className="tooltip" side="bottom">
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

/** The column stays until it has slid away. It slides when it is opened or closed, not when a page comes with it open. */
function useSlide(open: boolean) {
  const [was, setWas] = useState(open)
  const [slide, setSlide] = useState<'still' | 'in' | 'out' | null>(open ? 'still' : null)
  if (open !== was) {
    setWas(open)
    setSlide(open ? 'in' : 'out')
  }
  return { slide, settled: () => setSlide(open ? 'still' : null) }
}

/** The shell around details: a column or a drawer, with a title, what can be done, and a close button. */
export function DetailsPanel({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const { beside, open, setOpen } = useDetails()
  const wide = useIsWide()
  const { slide, settled } = useSlide(beside && open)

  useEffect(() => () => setPanel('details', false), [])

  const close = () => {
    // The column takes the focus with it when it goes. A drawer gives it back by itself.
    if (beside) document.querySelector<HTMLElement>(`[aria-controls="${ID}"]`)?.focus()
    setOpen(false)
  }
  const buttons = (
    <div className="panel-buttons">
      {actions}
      <IconButton label={text.details.close} onClick={close}>
        <AinaIcon name="close" />
      </IconButton>
    </div>
  )
  if (beside) {
    return slide ? (
      <aside
        id={ID}
        className="details"
        data-slide={slide}
        inert={slide === 'out'}
        onAnimationEnd={(e) => e.target === e.currentTarget && settled()}
        aria-labelledby="details-title"
      >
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
    <Drawer open={open} onOpenChange={setOpen} onOpenChangeComplete={(o) => !o && hasLeft('details')} side={side}>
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
  // A drawer opened for one page is not for the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is the change of page that counts
  useEffect(() => () => setPanel('details', false), [node.id])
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
            <AinaIcon name="menu-dots" />
          </MenuTrigger>
        ) : null
      }
    >
      <DetailsBody node={node} project={project} />
      {more ? <OnDemand of={more} fallback={null} quiet /> : null}
      <DetailsActions node={node} project={project} />
    </DetailsPanel>
  )
}

/** What people come here for, without looking through the menu: share, export, what changed. */
function DetailsActions({ node, project }: { node: TreeNode; project: Project }) {
  const { kind } = node
  const at = { projectId: project.id, nodeId: node.id }
  const link = canLink(kind) && can(project, 'owner')
  const history = canSeeHistory(project)
  if (!link && !canExport(kind) && !history) return null
  return (
    <ul className="details-actions">
      {link ? (
        <DetailsAction
          icon={<AinaIcon name="link" />}
          label={text.links.menu}
          run={() => openLink({ ...at, name: node.title })}
        />
      ) : null}
      {canExport(kind) ? (
        <DetailsAction
          icon={<AinaIcon name="download-minimalistic" />}
          label={text.nodeMenu.export}
          run={() => openExport({ ...at, kind, name: node.title })}
        />
      ) : null}
      {history ? (
        <DetailsAction icon={<AinaIcon name="history" />} label={text.history.title} run={() => openHistory(at)} />
      ) : null}
    </ul>
  )
}

function DetailsAction({ icon, label, run }: { icon: ReactNode; label: string; run: () => void }) {
  return (
    <li>
      <button type="button" className="details-action" onClick={() => leaveDetails(run)}>
        {icon}
        {label}
      </button>
    </li>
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
          <KindIcon size={14} />
          {isNodeKind(node.kind) ? text.kindName[node.kind] : text.unknownKind}
        </span>
      </Field>
      <ImportSource key={node.id} node={node} project={project} />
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
